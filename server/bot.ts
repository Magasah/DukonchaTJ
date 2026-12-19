import { Bot, InlineKeyboard, InputFile, webhookCallback, type Context } from 'grammy';
import { createHash } from 'node:crypto';
import express, { type Express } from 'express';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { esc, tjs } from './money.ts';
import { safe, type Notifier } from './notify.ts';
import { balance, requestLoginCode, requestOrderFix, reviewTopup, setOrderStatus, paidMoney, AppError } from './store.ts';
import { adminReply, userMessage } from './features.ts';
import { setReferrer } from './coins.ts';
import { sendBackup } from './jobs.ts';
import { randomUUID } from 'node:crypto';
import { upsertUser } from './store.ts';
import { getApp } from './features.ts';
import { formatBroadcast, nextRecipients, type Audience } from './broadcast.ts';
import type { AdminAlerts } from './jobs.ts';
import { createMembership, type Membership } from './membership.ts';
import { asLang, botLangs, bt, fromTelegram, langName, reasonText, type BotLang } from './botText.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { autoJob, fmtTon, type AutoDelivery, type AutoHooks } from './autodeliver.ts';

/** Приветственная анимация (GIF из «Загрузок», сжата в MP4 — Telegram показывает её как гифку). */
const welcomeFile = fileURLToPath(new URL('../public/brand/welcome.mp4', import.meta.url));

const rejectReasons: Record<string, string> = {
  nofunds: 'Деньги не поступили',
  amount: 'Сумма не совпадает с заявкой',
  fake: 'Чек недействителен',
  dup: 'Этот чек уже использован',
};
const cancelReasons: Record<string, string> = {
  stock: 'Временно нет в наличии',
  recipient: 'Неверный получатель',
  other: 'Отменено продавцом',
};
const statusText: Record<string, string> = { paid: '🟡 Оплачен, ждёт', processing: '🔵 В работе', done: '✅ Выполнен', cancelled: '❌ Отменён' };
const kindIcon: Record<string, string> = { stars: '⭐️', premium: '💎', steam: '🎮', product: '🛍' };

export type BotHandle = { notifier: Notifier; membership: Membership; avatar(userId: string): Promise<Buffer | null>; alerts: AdminAlerts; setAuto(auto: AutoDelivery): void; autoHooks(): AutoHooks; mount(app: Express): void; start(): Promise<void>; stop(): Promise<void>; username(): string };

export function createBot(db: Db, config: Config): BotHandle {
  const bot = new Bot(config.botToken);
  const admins = [...config.adminIds];
  const isAdmin = (ctx: Context) => !!ctx.from && config.adminIds.has(String(ctx.from.id));
  let auto: AutoDelivery | null = null;   // автовыдача Fragment (есть, только если заданы ключи)
  const alertedAt = new Map<string, number>();
  const webhookSecret = createHash('sha256').update('wh:' + config.sessionSecret).digest('hex').slice(0, 48);
  // Кнопка открывает Mini App сразу на нужном экране (/order/5). Чужой заказ по такой ссылке не откроется: сервер отдаёт только свои.
  const appButton = (text: string, path = '') => new InlineKeyboard().webApp(text, config.publicUrl + '/' + path);

  /* ---------- тексты ---------- */
  const who = (u: { first_name?: string; username?: string; user_id?: string }) =>
    `${esc(u.first_name || 'Без имени')}${u.username ? ' @' + esc(u.username) : ''} · <code>${esc(u.user_id)}</code>`;

  async function topupCard(id: string) {
    const t = (await db.query(`SELECT t.*, u.first_name, u.username, s.status AS similar_status, s.user_id AS similar_user, s.submitted_at AS similar_at
      FROM topups t JOIN users u ON u.id=t.user_id LEFT JOIN topups s ON s.id=t.receipt_similar WHERE t.id=$1`, [id])).rows[0];
    if (!t) return null;
    const similarStatus: Record<string, string> = { approved: 'уже зачислен', pending: 'ждёт проверки', rejected: 'был отклонён' };
    const warn = t.receipt_similar
      ? `⚠️ <b>Похоже на повторный чек</b> (совпадение ${Math.round((1 - t.receipt_distance / 1024) * 100)}%): заявка <code>${String(t.receipt_similar).slice(0, 8)}</code> ${similarStatus[t.similar_status] ?? ''}`
        + `${String(t.similar_user) !== String(t.user_id) ? ', <b>другой покупатель</b>' : ''}. Сверьте время и номер операции в банке.` : '';
    const head = t.status === 'pending' ? '💳 <b>Новое пополнение — проверьте чек</b>'
      : t.status === 'approved' ? '✅ <b>Пополнение зачислено</b>' : '❌ <b>Пополнение отклонено</b>';
    const text = [head, '',
      `Должно прийти: <b>${tjs(t.pay_amount)}</b>${t.fee ? ` (на баланс ${tjs(t.amount)} + комиссия ${tjs(t.fee)})` : ''}`,
      `Способ: ${esc(t.method_name)} (${esc(t.details)})`,
      `Покупатель: ${who(t)}`,
      `Заявка: <code>${t.id.slice(0, 8)}</code>`,
      warn ? '\n' + warn : '',
      t.reason ? `Причина: ${esc(t.reason)}` : '',
    ].filter(Boolean).join('\n');
    const keyboard = t.status === 'pending'
      ? new InlineKeyboard().text(`✅ Зачислить ${tjs(t.amount)}`, `ta:${t.id}`).row().text('❌ Отклонить', `tr:${t.id}`)
      : undefined;
    return { t, text, keyboard };
  }

  const isLogin = (t: string | null) => t === 'tg_login' || t === 'tiktok_login';
  async function orderCard(id: number) {
    const o = (await db.query(`SELECT o.*, u.first_name, u.username, c.input_label, c.input_type, c.delivery AS delivery_mode, c.ingame_handoff,
      (o.fix_requested_at IS NOT NULL AND o.fix_submitted_at IS NULL) AS fix_waiting
      FROM orders o JOIN users u ON u.id=o.user_id LEFT JOIN categories c ON c.id=o.category_id WHERE o.id=$1`, [id])).rows[0];
    if (!o) return null;
    const job = auto && (o.kind === 'stars' || o.kind === 'premium') ? await autoJob(db, o.id) : null;
    const inFlight = job && ['paying', 'sent'].includes(job.status);
    const recipient = o.kind === 'steam' ? `Логин Steam: <code>${esc(o.recipient)}</code>`
      : o.kind === 'product' ? (o.input_type === 'none' ? 'Выдача: <b>код</b> — ответьте реплаем на это сообщение кодом' : `${esc(o.input_label || 'Получатель')}: <code>${o.input_type === 'tg_username' ? '@' : ''}${esc(o.recipient)}</code>`)
      : `Получатель: <code>@${esc(o.recipient)}</code>`;
    // Через вход: пароль в бот не отправляем никогда — только «есть / нет», открыть можно в админке после 2FA.
    const login = isLogin(o.input_type) ? [
      `🔐 Вход в аккаунт · пароль: ${o.secret_box ? '<b>указан</b> (открыть в админке)' : o.input_type === 'tg_login' ? 'облачного пароля нет' : '—'}`,
      o.code_submitted_at ? '🔑 Код от покупателя получен' : o.code_requested_at ? '⏳ Код запрошен, ждём покупателя' : 'Когда начнёте вход — нажмите «Запросить код».',
      o.secret_wiped_at && !['paid', 'processing'].includes(o.status) ? '🧹 Данные входа стёрты' : '',
    ].filter(Boolean).join('\n') : '';
    const text = [
      `${kindIcon[o.kind]} <b>Заказ №${o.id}</b> · ${statusText[o.status]}`, '',
      `<b>${esc(o.title)}</b>`, recipient, login,
      `Оплачено: <b>${tjs(o.price)}</b>${o.fee ? ` + сбор ${tjs(o.fee)}${o.fee_coins ? ' (батарейкой 🔋)' : ''}` : ''} · закупка ${tjs(o.cost)} · прибыль ${tjs(o.profit)}`,
      `Покупатель: ${who(o)}`,
      o.cancel_reason ? `Причина: ${esc(o.cancel_reason)}` : '',
      o.fix_waiting ? `✏️ <b>Ждём новые данные</b> от покупателя (${esc(reasonText('ru', o.fix_reason))}) — отмена через 24 ч без ответа` : '',
      !o.fix_waiting && o.fix_count > 0 ? `✏️ Данные исправлены покупателем (${o.fix_count}×)` : '',
      o.ingame_handoff && ['paid', 'processing'].includes(o.status)
        ? (o.ready_at ? `🎮 <b>Покупатель в игре и готов</b> · ${dushanbeTime(o.ready_at)}${o.ready_count > 1 ? ` (нажал ${o.ready_count}×)` : ''}` : '🎮 Ждём, когда покупатель зайдёт в игру и нажмёт «Готов»') : '',
      autoLine(job),
      o.delivery ? `Выдано: <tg-spoiler>${esc(o.delivery)}</tg-spoiler>` : '',
      o.delivery_mode === 'code' && ['paid', 'processing'].includes(o.status) ? '\n<i>Чтобы выдать код, ответьте на это сообщение текстом кода.</i>' : '',
    ].filter(Boolean).join('\n');
    const keyboard = new InlineKeyboard();
    if (job && ['paid', 'processing'].includes(o.status)) {
      if (job.status === 'quoted') keyboard.text(`⚡ Оплатить ${fmtTon(job.ton_nano)}`, `ap:${o.id}`).row();
      if (job.status === 'failed') keyboard.text('⚡ Оплатить снова', `ap:${o.id}`).text('🔄 Новая цена', `ar:${o.id}`).row();
      if (job.status === 'quoted' || job.status === 'failed') keyboard.text('✋ Выдам вручную', `am:${o.id}`).row();
      if (job.status === 'manual') keyboard.text('🔄 Попробовать Fragment', `ar:${o.id}`).row();
    } else if (auto && !job && (o.kind === 'stars' || o.kind === 'premium') && ['paid', 'processing'].includes(o.status)) keyboard.text('⚡ Fragment: узнать цену', `ar:${o.id}`).row();
    if (inFlight) return { o, text, keyboard: new InlineKeyboard().text('🔄 Обновить', `ob:${o.id}`) };
    if (o.status === 'paid') keyboard.text('🔵 Взял в работу', `op:${o.id}`).row();
    if (isLogin(o.input_type) && ['paid', 'processing'].includes(o.status) && !o.fix_waiting) keyboard.text(o.code_requested_at ? '🔑 Запросить код ещё раз' : '🔑 Запросить код', `rc:${o.id}`).row();
    if (['paid', 'processing'].includes(o.status) && (o.kind !== 'product' || (o.input_type && o.input_type !== 'none'))) keyboard.text(o.fix_waiting ? '⏳ Ждём новые данные…' : '✏️ Данные неверные', `rf:${o.id}`).row();
    // Связаться с покупателем: личка в Telegram (если есть @username) или через Mini App — «Написать через бота» в заказе.
    if (['paid', 'processing'].includes(o.status)) {
      if (o.username) keyboard.url('💬 Написать покупателю', `https://t.me/${o.username}`);
      else keyboard.webApp('💬 Написать через бота', `${config.publicUrl}/admin/user/${o.user_id}`);
      keyboard.row();
    }
    if (['paid', 'processing'].includes(o.status)) {
      if (o.delivery_mode !== 'code') keyboard.text('✅ Выполнен', `od:${o.id}`);
      keyboard.text('❌ Отменить', `oc:${o.id}`);
    }
    return { o, text, keyboard: ['paid', 'processing'].includes(o.status) ? keyboard : undefined };
  }

  function autoLine(job: Awaited<ReturnType<typeof autoJob>>) {
    if (!job) return '';
    const name = job.recipient_name ? ` · ${esc(job.recipient_name)}` : '';
    const err = esc(job.error || '');
    switch (job.status) {
      case 'quoting': return '⚡ Fragment: узнаём цену…';
      case 'quoted': return `⚡ <b>Fragment: ${fmtTon(job.ton_nano)}</b> ≈ ${tjs(job.cost_dirams)} · прибыль ${tjs(job.profit_dirams)}${name}\n<i>Нажмите «Оплатить» — бот сам купит и закроет заказ.</i>`;
      case 'paying': return '⏳ Fragment: оплачиваем…';
      case 'sent': return `⏳ Fragment: ${fmtTon(job.ton_nano)} отправлено, ждём подтверждения сети (до минуты)`;
      case 'confirmed': return `✅ Fragment: оплачено ${fmtTon(job.ton_nano)}${job.tx_hash ? ` · <a href="https://tonviewer.com/transaction/${esc(job.tx_hash)}">tx</a>` : ''}`;
      case 'failed': return `⚠️ Fragment: ${err}`;
      case 'unknown': return `❓ <b>Fragment: ${err}</b>`;
      default: return `✋ Fragment: ${err || 'вручную'}`;
    }
  }

  /** Обновить карточку у всех админов (после решения одного из них). */
  async function refreshAdminCards(entity: 'topup' | 'order', id: string, card: { text: string; keyboard?: InlineKeyboard }) {
    const { rows } = await db.query('SELECT chat_id, message_id, is_photo FROM admin_messages WHERE entity=$1 AND entity_id=$2', [entity, id]);
    await Promise.all(rows.map(async (m) => {
      const options = { parse_mode: 'HTML' as const, reply_markup: card.keyboard ?? new InlineKeyboard() };
      try {
        if (m.is_photo) await bot.api.editMessageCaption(m.chat_id, m.message_id, { caption: card.text, ...options });
        else await bot.api.editMessageText(m.chat_id, m.message_id, card.text, options);
      } catch (error) {
        if (!String((error as Error).message).includes('message is not modified')) throw error;
      }
    }));
  }

  async function remember(entity: 'topup' | 'order' | 'ticket', id: string, chatId: number | string, messageId: number, isPhoto: boolean) {
    await db.query(`INSERT INTO admin_messages VALUES ($1,$2,$3,$4,$5) ON CONFLICT (entity, entity_id, chat_id) DO UPDATE SET message_id=$4, is_photo=$5`,
      [entity, id, chatId, messageId, isPhoto]);
  }

  /* ---------- язык и подписка покупателя ---------- */
  const membership = createMembership(db, (channel, userId) => bot.api.getChatMember(channel, Number(userId)),
    (message) => {
      console.warn('membership:', message);
      // Админу — только то, что требует действия (membership сам ограничивает частоту: не чаще раза в час).
      void Promise.all(admins.map((chat) => bot.api.sendMessage(chat, `⚠️ <b>Проверка подписки</b>\n${esc(message)}`, { parse_mode: 'HTML' }).catch(() => {})));
    });
  const langOf = async (userId: string): Promise<BotLang> => asLang((await db.query('SELECT lang FROM users WHERE id=$1', [userId])).rows[0]?.lang);

  async function tellUser(userId: string, text: string | ((lang: BotLang) => string), path = '') {
    try {
      const lang = await langOf(userId);
      await bot.api.sendMessage(userId, typeof text === 'function' ? text(lang) : text, { parse_mode: 'HTML', reply_markup: appButton(bt(lang, 'openApp'), path) });
    } catch (error) {
      console.warn('user not reachable', userId, (error as Error).message);
      if ((error as { error_code?: number }).error_code === 403) await db.query('UPDATE users SET bot_blocked=true WHERE id=$1', [userId]).catch(() => {});
    }
  }

  /** Время по Душанбе для карточек админа: «14:05». */
  const dushanbeTime = (d: Date | string) => new Date(new Date(d).getTime() + 5 * 3600_000).toISOString().slice(11, 16);

  /* ---------- уведомления ---------- */
  const notifier: Notifier = {
    async topupSubmitted(id) {
      const card = await topupCard(id);
      if (!card) return;
      const receipt = (await db.query('SELECT receipt FROM topups WHERE id=$1', [id])).rows[0]?.receipt as Buffer | undefined;
      await Promise.all(admins.map(async (chat) => {
        const sent = receipt
          ? await bot.api.sendPhoto(chat, new InputFile(receipt, 'receipt.webp'), { caption: card.text, parse_mode: 'HTML', reply_markup: card.keyboard })
          : await bot.api.sendMessage(chat, card.text, { parse_mode: 'HTML', reply_markup: card.keyboard });
        await remember('topup', id, chat, sent.message_id, !!receipt);
      }));
      await tellUser(card.t.user_id, (l) => bt(l, 'topupReceived', { amount: tjs(card.t.pay_amount) }), 'wallet');
    },
    async topupReviewed(id) {
      const card = await topupCard(id);
      if (!card) return;
      await refreshAdminCards('topup', id, card);
      if (card.t.status === 'approved') {
        const bal = await balance(db, card.t.user_id);
        await tellUser(card.t.user_id, (l) => bt(l, 'topupApproved', { amount: tjs(card.t.amount), balance: tjs(bal) }), '');
      } else if (card.t.status === 'rejected') {
        await tellUser(card.t.user_id, (l) => bt(l, 'topupRejected', { amount: tjs(card.t.amount), reason: esc(reasonText(l, card.t.reason)) }), 'wallet');
      }
    },
    async orderCreated(id) {
      const card = await orderCard(id);
      if (!card) return;
      await Promise.all(admins.map(async (chat) => {
        const sent = await bot.api.sendMessage(chat, card.text, { parse_mode: 'HTML', reply_markup: card.keyboard });
        await remember('order', String(id), chat, sent.message_id, false);
      }));
      await tellUser(card.o.user_id, (l) => bt(l, card.o.ingame_handoff ? 'orderCreatedHandoff' : 'orderCreated', { id: card.o.id, title: esc(card.o.title) }), `order/${card.o.id}`);
    },
    async supportMessage(ticketId, text) {
      const t = (await db.query('SELECT t.user_id, u.first_name, u.username FROM support_tickets t JOIN users u ON u.id=t.user_id WHERE t.id=$1', [ticketId])).rows[0];
      if (!t) return;
      const card = `💬 <b>Поддержка · чат №${ticketId}</b>\n${who(t)}\n\n${esc(text.slice(0, 1000))}\n\n<i>Ответьте реплаем на это сообщение или откройте чат.</i>`;
      await Promise.all(admins.map(async (chat) => {
        const sent = await bot.api.sendMessage(chat, card, { parse_mode: 'HTML', reply_markup: appButton('Открыть чат', `admin/chat/${ticketId}`) });
        await remember('ticket', String(ticketId), chat, sent.message_id, false);
      }));
    },
    async supportPhoto(ticketId, webp) {
      const t = (await db.query('SELECT u.first_name, u.username FROM support_tickets t JOIN users u ON u.id=t.user_id WHERE t.id=$1', [ticketId])).rows[0];
      if (!t) return;
      const jpeg = await sharp(webp).jpeg({ quality: 85 }).toBuffer();   // Telegram надёжно показывает фото в JPEG
      const caption = `📷 <b>Чат №${ticketId}</b> · ${who(t)}\n<i>Ответьте реплаем или откройте чат.</i>`;
      await Promise.all(admins.map(async (chat) => {
        const sent = await bot.api.sendPhoto(chat, new InputFile(jpeg, 'photo.jpg'), { caption, parse_mode: 'HTML', reply_markup: appButton('Открыть чат', `admin/chat/${ticketId}`) });
        await remember('ticket', String(ticketId), chat, sent.message_id, true);
      }));
    },
    async giveawayWon(userId, title, prize) {
      await tellUser(userId, (l) => bt(l, 'giveawayWon', { title: esc(title), prize: esc(prize) }), 'giveaways');
    },
    async supportReply(userId, text) {
      await tellUser(userId, (l) => bt(l, 'supportReply', { text: esc(text) }), 'support');
    },
    async balanceAdjusted(userId, amount, note) {
      const bal = await balance(db, userId);
      await tellUser(userId, (l) => bt(l, amount > 0 ? 'credited' : 'debited', { amount: tjs(Math.abs(amount)), note: esc(note), balance: tjs(bal) }), 'wallet');
    },
    async reviewCreated(id) {
      const r = (await db.query('SELECT r.*, u.first_name, u.username FROM reviews r JOIN users u ON u.id=r.user_id WHERE r.id=$1', [id])).rows[0];
      if (!r) return;
      const text = `${'⭐️'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)} <b>Новый отзыв</b>\n${esc(r.title)}\n${who(r)}${r.text ? `\n\n«${esc(r.text)}»` : ''}`;
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Отзывы', 'admin/reviews') })));
    },
    async fixRequested(id) {
      const o = (await db.query('SELECT user_id, title, fix_reason FROM orders WHERE id=$1', [id])).rows[0];
      if (!o) return;
      await tellUser(o.user_id, (l) => bt(l, 'fixRequest', { id, title: esc(o.title), reason: esc(reasonText(l, o.fix_reason)) }), `order/${id}`);
    },
    async fixSubmitted(id) {
      const o = (await db.query('SELECT o.title, u.first_name, u.username FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=$1', [id])).rows[0];
      if (!o) return;
      const text = `✏️ <b>Новые данные · заказ №${id}</b>\n${esc(o.title)} · ${who(o)}\nПокупатель исправил данные — можно продолжать.`;
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Открыть заказ', 'admin/orders') }).catch(() => {})));
      const card = await orderCard(id);
      if (card) await refreshAdminCards('order', String(id), card);
    },
    async codeRequested(id) {
      const o = (await db.query('SELECT o.user_id, o.title, c.input_type FROM orders o LEFT JOIN categories c ON c.id=o.category_id WHERE o.id=$1', [id])).rows[0];
      if (!o) return;
      await tellUser(o.user_id, (l) => bt(l, o.input_type === 'tg_login' ? 'codeRequestTg' : 'codeRequestTiktok', { id, title: esc(o.title) }), `order/${id}`);
    },
    async codeSubmitted(id, code) {
      const o = (await db.query('SELECT o.title, u.first_name, u.username, o.user_id FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=$1', [id])).rows[0];
      if (!o) return;
      // Код одноразовый и короткоживущий: показываем под спойлером и удаляем сообщение через 10 минут.
      const text = `🔑 <b>Код входа · заказ №${id}</b>\n${esc(o.title)} · ${who(o)}\n\nКод: <tg-spoiler><code>${esc(code)}</code></tg-spoiler>\n<i>Сообщение удалится через 10 минут.</i>`;
      await Promise.all(admins.map(async (chat) => {
        const sent = await bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Открыть заказы', 'admin/orders') }).catch(() => null);
        if (sent) setTimeout(() => { void bot.api.deleteMessage(chat, sent.message_id).catch(() => {}); }, 10 * 60_000).unref();
      }));
      const card = await orderCard(id);
      if (card) await refreshAdminCards('order', String(id), card);
    },
    async orderReady(id) {
      const o = (await db.query(`SELECT o.title, o.recipient, o.ready_count, c.input_label, u.first_name, u.username
        FROM orders o JOIN users u ON u.id=o.user_id LEFT JOIN categories c ON c.id=o.category_id WHERE o.id=$1`, [id])).rows[0];
      if (!o) return;
      const text = [`🎮 <b>Покупатель в игре · заказ №${id}</b>${o.ready_count > 1 ? ` · напоминает ${o.ready_count}-й раз` : ''}`,
        `${esc(o.title)} · ${who(o)}`, '',
        `${esc(o.input_label || 'ID игрока')}: <code>${esc(o.recipient)}</code>`,
        '', 'Можно передавать — покупатель ждёт в игре.'].join('\n');
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Открыть заказ', 'admin/orders') }).catch(() => {})));
      const card = await orderCard(id);
      if (card) await refreshAdminCards('order', String(id), card);
    },
    async broadcastQueued(id) { void runBroadcast(id); },
    async broadcastTest(adminId, text, withButton) {
      const lang = await langOf(adminId);
      await bot.api.sendMessage(adminId, '🧪 <i>Пробная рассылка — видите только вы</i>\n\n' + formatBroadcast(text),
        { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: withButton ? appButton(bt(lang, 'openShop')) : undefined });
    },
    async serverError(text) {
      // Не чаще раза в 5 минут: при массовом сбое админ получит одно сообщение, а не тысячу.
      if (Date.now() - lastErrorAlert < 5 * 60_000) return;
      lastErrorAlert = Date.now();
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, `🚨 <b>Сбой на сервере</b>\n<code>${esc(text.slice(0, 500))}</code>\n\nПодробности: Railway → сервис → Deploy Logs`, { parse_mode: 'HTML' }).catch(() => {})));
    },
    async orderUpdated(id) {
      const card = await orderCard(id);
      if (!card) return;
      await refreshAdminCards('order', String(id), card);
      const o = card.o;
      if (o.status === 'processing') await tellUser(o.user_id, (l) => bt(l, 'orderProcessing', { id: o.id, title: esc(o.title) }), `order/${o.id}`);
      if (o.status === 'done') {
        const coins = (await db.query("SELECT amount FROM coin_ledger WHERE kind='cashback' AND ref=$1 AND user_id=$2", [String(o.id), o.user_id])).rows[0]?.amount ?? 0;
        await tellUser(o.user_id, (l) => bt(l, 'orderDone', { id: o.id, title: esc(o.title) }) + (o.delivery ? bt(l, 'orderCode', { code: esc(o.delivery) }) : '') + (coins ? bt(l, 'orderCashback', { coins }) : '') + bt(l, 'orderThanks'), `order/${o.id}`);
        // Первый заказ приглашённого друга — порадуем пригласившего.
        const ref = (await db.query("SELECT user_id, amount FROM coin_ledger WHERE kind='referral' AND ref=$1 AND created_at > now() - interval '10 minutes'", [String(o.user_id)])).rows[0];
        if (ref) await tellUser(String(ref.user_id), (l) => bt(l, 'referralReward', { coins: ref.amount }), 'coins');
      }
      if (o.status === 'cancelled') await tellUser(o.user_id, (l) => bt(l, 'orderCancelled', { id: o.id, reason: esc(reasonText(l, o.cancel_reason)), amount: tjs(paidMoney(o)) })
        + (o.coins + o.fee_coins ? bt(l, 'coinsBack', { coins: o.coins + o.fee_coins }) : ''), `order/${o.id}`);
    },
  };

  /* ---------- рассылка: ~20 сообщений в секунду (лимит Telegram — 30), с паузой при 429 и продолжением после перезапуска ---------- */
  let lastErrorAlert = 0;
  const running = new Set<number>();
  async function runBroadcast(id: number) {
    if (running.has(id)) return;
    running.add(id);
    try {
      for (;;) {
        const b = (await db.query('SELECT * FROM broadcasts WHERE id=$1', [id])).rows[0];
        if (!b || b.status !== 'sending') return;
        const batch = await nextRecipients(db, { audience: b.audience as Audience, cursor: b.cursor });
        if (!batch.length) {
          await db.query("UPDATE broadcasts SET status='done', finished_at=now() WHERE id=$1 AND status='sending'", [id]);
          const fin = (await db.query('SELECT sent, failed, total FROM broadcasts WHERE id=$1', [id])).rows[0];
          await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, `📣 Рассылка №${id} завершена: доставлено <b>${fin.sent}</b> из ${fin.total}${fin.failed ? `, не доставлено ${fin.failed} (остановили бота)` : ''}.`, { parse_mode: 'HTML' }).catch(() => {})));
          return;
        }
        let sent = 0, failed = 0;
        const html = formatBroadcast(b.text);
        for (const u of batch) {
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              await bot.api.sendMessage(u.id, html, { parse_mode: 'HTML', link_preview_options: { is_disabled: true },
                reply_markup: b.with_button ? appButton(bt(asLang(u.lang), 'openShop')) : undefined });
              sent++;
              break;
            } catch (error) {
              const e = error as { error_code?: number; parameters?: { retry_after?: number } };
              if (e.error_code === 429) { await new Promise((r) => setTimeout(r, ((e.parameters?.retry_after ?? 3) + 1) * 1000)); continue; }
              if (e.error_code === 403 || e.error_code === 400) await db.query('UPDATE users SET bot_blocked=true WHERE id=$1', [u.id]);
              failed++;
              break;
            }
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        await db.query('UPDATE broadcasts SET sent=sent+$2, failed=failed+$3, cursor=$4 WHERE id=$1', [id, sent, failed, batch[batch.length - 1].id]);
      }
    } catch (error) {
      console.error('broadcast', id, (error as Error).message);
    } finally { running.delete(id); }
  }

  /* ---------- напоминания и отчёт админу ---------- */
  const alerts: AdminAlerts = {
    async nudgeTopup(userId, amount, method) {
      await tellUser(userId, (l) => bt(l, 'topupNudge', { amount: tjs(amount), method: esc(method) }), 'wallet');
    },
    async remindTopup(id, minutes) {
      const t = (await db.query('SELECT t.pay_amount, t.method_name, u.first_name, u.username, t.user_id FROM topups t JOIN users u ON u.id=t.user_id WHERE t.id=$1', [id])).rows[0];
      if (!t) return;
      const text = `⏰ <b>Чек ждёт уже ${minutes >= 60 ? 'час' : minutes + ' мин'}</b>\n${tjs(t.pay_amount)} · ${esc(t.method_name)}\n${who(t)}\n\nПокупатель ждёт — проверьте перевод.`;
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Открыть чеки', 'admin/receipts') }).catch(() => {})));
    },
    async remindOrder(id, minutes) {
      const o = (await db.query('SELECT o.title, o.price, u.first_name, u.username, o.user_id FROM orders o JOIN users u ON u.id=o.user_id WHERE o.id=$1', [id])).rows[0];
      if (!o) return;
      const text = `⏰ <b>Заказ №${id} не выполнен уже ${minutes >= 60 ? Math.round(minutes / 60) + ' ч' : minutes + ' мин'}</b>\n${esc(o.title)} · ${tjs(o.price)}\n${who(o)}`;
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Открыть заказы', 'admin/orders') }).catch(() => {})));
    },
    async dailyReport(text) {
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Админка', 'admin') }).catch(() => {})));
    },
    async ordersCancelled(ids) {
      for (const id of ids) await notifier.orderUpdated(id);
    },
    async leaderPrizes(winners, month) {
      for (const w of winners) await tellUser(w.user_id, (l) => bt(l, 'leaderWon', { place: w.place, coins: w.coins, month }), 'leaders');
      const text = `🏆 <b>Таблица лидеров ${month}</b> — призы выплачены:\n` + winners.map((w) => `${w.place}. ${esc(w.name)} — ${w.coins} танга`).join('\n');
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML' }).catch(() => {})));
    },
    async backup(file, name, caption) {
      // protect_content: файл нельзя переслать из чата с ботом
      await Promise.all(admins.map((chat) => bot.api.sendDocument(chat, new InputFile(file, name), { caption, parse_mode: 'HTML', protect_content: true }).catch((e) => console.error('backup send', e.message))));
    },
  };

  /* ---------- антиспам: не больше 20 действий в минуту от одного человека (админов не ограничиваем) ---------- */
  const floods = new Map<number, { n: number; until: number; warned: boolean }>();
  setInterval(() => { const now = Date.now(); for (const [k, v] of floods) if (v.until < now) floods.delete(k); }, 60_000).unref();
  bot.use(async (ctx, next) => {
    const id = ctx.from?.id;
    if (!id || config.adminIds.has(String(id))) return next();
    const now = Date.now();
    let e = floods.get(id);
    if (!e || e.until < now) { if (floods.size > 100_000) floods.clear(); e = { n: 0, until: now + 60_000, warned: false }; floods.set(id, e); }
    if (++e.n <= 20) return next();
    if (ctx.callbackQuery) return void ctx.answerCallbackQuery({ text: '⏳' }).catch(() => {});
    if (!e.warned && ctx.chat?.type === 'private') { e.warned = true; await ctx.reply('⏳ Слишком часто. Подождите минуту.').catch(() => {}); }
  });

  /* ---------- покупатель: язык → подписка → меню (inline-кнопки, всё редактируется на месте) ---------- */
  const saveUser = async (from: NonNullable<Context['from']>) => {
    await upsertUser(db, { id: String(from.id), username: from.username ?? '', firstName: from.first_name ?? '',
      lastName: from.last_name ?? '', photoUrl: '', languageCode: from.language_code ?? '', isPremium: from.is_premium === true });
    await db.query('UPDATE users SET bot_blocked=false WHERE id=$1 AND bot_blocked', [String(from.id)]);   // снова пишет боту — снова получает рассылки
  };
  const userState = async (userId: string) => (await db.query('SELECT lang, lang_chosen, blocked FROM users WHERE id=$1', [userId])).rows[0] as
    { lang: string; lang_chosen: boolean; blocked: boolean } | undefined;
  const channelName = async () => (await getApp(db)).requiredChannel;

  const langKeyboard = (back: boolean, lang: BotLang) => {
    const kb = new InlineKeyboard();
    for (const l of botLangs) kb.text(langName[l], `u:lang:${l}`).row();
    if (back) kb.text(bt(lang, 'back'), 'u:settings');
    return kb;
  };
  const menuKeyboard = (lang: BotLang, channel: string) => {
    const kb = new InlineKeyboard().webApp(bt(lang, 'openShop'), config.publicUrl || 'https://t.me').row()
      .text(bt(lang, 'settings'), 'u:settings').text(bt(lang, 'support'), 'u:support').row();
    if (channel) kb.url(bt(lang, 'channel'), `https://t.me/${channel}`);
    return kb;
  };
  const subscribeKeyboard = (lang: BotLang, channel: string) =>
    new InlineKeyboard().url(bt(lang, 'subscribeBtn'), `https://t.me/${channel}`).row().text(bt(lang, 'checkBtn'), 'u:check');

  /** Главное меню: анимация + приветствие + кнопки. file_id запоминаем, чтобы не загружать видео каждый раз. */
  async function sendMenu(chatId: number, lang: BotLang) {
    const channel = await channelName();
    const extra = { caption: bt(lang, 'welcome'), parse_mode: 'HTML' as const, reply_markup: menuKeyboard(lang, channel) };
    const cached = (await db.query("SELECT file_id FROM bot_files WHERE key='welcome'")).rows[0]?.file_id as string | undefined;
    if (cached) {
      try { return await bot.api.sendAnimation(chatId, cached, extra); } catch { /* file_id устарел (новый бот) — загрузим заново */ }
    }
    try {
      const sent = await bot.api.sendAnimation(chatId, new InputFile(readFileSync(welcomeFile), 'dukoncha.mp4'), { ...extra, width: 640, height: 360, duration: 3 });
      const fileId = sent.animation?.file_id ?? sent.document?.file_id;
      if (fileId) await db.query("INSERT INTO bot_files (key, file_id) VALUES ('welcome',$1) ON CONFLICT (key) DO UPDATE SET file_id=$1, updated_at=now()", [fileId]);
      return sent;
    } catch {
      return bot.api.sendMessage(chatId, extra.caption, { parse_mode: 'HTML', reply_markup: extra.reply_markup });
    }
  }

  /** Шаг после выбора языка: подписка (если требуется), затем меню. */
  async function continueFlow(chatId: number, userId: string, lang: BotLang, force = false) {
    const channel = await channelName();
    if (channel && !isAdminId(userId) && !(await membership.check(userId, channel, force))) {
      await bot.api.sendMessage(chatId, `${bt(lang, 'subscribeTitle')}\n\n${bt(lang, 'subscribeText', { channel: '@' + channel })}`,
        { parse_mode: 'HTML', reply_markup: subscribeKeyboard(lang, channel), link_preview_options: { is_disabled: true } });
      return;
    }
    await sendMenu(chatId, lang);
  }
  const isAdminId = (id: string) => config.adminIds.has(id);

  bot.command('start', async (ctx) => {
    if (ctx.chat.type !== 'private' || !ctx.from) return;
    await saveUser(ctx.from);
    // Ссылка-приглашение t.me/бот?start=ref_123: привязываем пригласившего (только новым, см. coins.ts).
    if (typeof ctx.match === 'string' && ctx.match.startsWith('ref_')) await setReferrer(db, String(ctx.from.id), ctx.match).catch(() => {});
    const st = await userState(String(ctx.from.id));
    if (st?.blocked) return void ctx.reply(bt(asLang(st.lang), 'blocked'));
    if (!st?.lang_chosen) {
      return void ctx.reply(bt(fromTelegram(ctx.from.language_code), 'chooseLang'), { parse_mode: 'HTML', reply_markup: langKeyboard(false, fromTelegram(ctx.from.language_code)) });
    }
    await continueFlow(ctx.chat.id, String(ctx.from.id), asLang(st.lang));
  });
  bot.command(['settings', 'language'], async (ctx) => {
    if (ctx.chat.type !== 'private' || !ctx.from) return;
    await saveUser(ctx.from);
    const lang = await langOf(String(ctx.from.id));
    await ctx.reply(bt(lang, 'settingsTitle', { lang: langName[lang] }), { parse_mode: 'HTML',
      reply_markup: new InlineKeyboard().text(bt(lang, 'changeLang'), 'u:langs').row().text(bt(lang, 'back'), 'u:menu') });
  });
  bot.command('support', async (ctx) => {
    if (ctx.chat.type !== 'private' || !ctx.from) return;
    await saveUser(ctx.from);
    const lang = await langOf(String(ctx.from.id));
    await ctx.reply(bt(lang, 'supportTitle'), { parse_mode: 'HTML', reply_markup: supportKeyboard(lang) });
  });
  const supportKeyboard = (lang: BotLang) => new InlineKeyboard().webApp(bt(lang, 'openSupport'), (config.publicUrl || 'https://t.me') + '/support').row().text(bt(lang, 'back'), 'u:menu');

  /** Экран внутри сообщения-меню: у анимации меняем подпись, у текста — сам текст. */
  async function show(ctx: Context, text: string, keyboard: InlineKeyboard) {
    const msg = ctx.callbackQuery?.message;
    try {
      if (msg && ('animation' in msg || 'document' in msg) && (msg.animation || msg.document)) await ctx.editMessageCaption({ caption: text, parse_mode: 'HTML', reply_markup: keyboard });
      else await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: keyboard, link_preview_options: { is_disabled: true } });
    } catch (error) {
      if (!String((error as Error).message).includes('message is not modified')) await ctx.reply(text, { parse_mode: 'HTML', reply_markup: keyboard });
    }
  }

  bot.callbackQuery(/^u:/, async (ctx) => {
    const userId = String(ctx.from.id);
    const [, action, value] = ctx.callbackQuery.data.split(':');
    await saveUser(ctx.from);
    const st = await userState(userId);
    let lang = asLang(st?.lang);
    if (st?.blocked) return void ctx.answerCallbackQuery({ text: bt(lang, 'blocked'), show_alert: true });
    const channel = await channelName();
    switch (action) {
      case 'lang': {
        if (!botLangs.includes(value as BotLang)) return void ctx.answerCallbackQuery();
        lang = value as BotLang;
        const first = !st?.lang_chosen;
        await db.query('UPDATE users SET lang=$2, lang_chosen=true WHERE id=$1', [userId, lang]);
        await ctx.answerCallbackQuery({ text: bt(lang, 'langSaved') });
        if (first) {
          await ctx.editMessageText(bt(lang, 'langSaved')).catch(() => {});
          return void continueFlow(ctx.chat!.id, userId, lang);
        }
        return void show(ctx, bt(lang, 'settingsTitle', { lang: langName[lang] }), new InlineKeyboard().text(bt(lang, 'changeLang'), 'u:langs').row().text(bt(lang, 'back'), 'u:menu'));
      }
      case 'check': {
        const ok = !channel || await membership.check(userId, channel, true);
        if (!ok) return void ctx.answerCallbackQuery({ text: bt(lang, 'notSubscribed'), show_alert: true });
        await ctx.answerCallbackQuery({ text: bt(lang, 'subscribedOk') });
        await ctx.editMessageText(bt(lang, 'subscribedOk')).catch(() => {});
        return void sendMenu(ctx.chat!.id, lang);
      }
      case 'settings':
        await ctx.answerCallbackQuery();
        return void show(ctx, bt(lang, 'settingsTitle', { lang: langName[lang] }), new InlineKeyboard().text(bt(lang, 'changeLang'), 'u:langs').row().text(bt(lang, 'back'), 'u:menu'));
      case 'langs':
        await ctx.answerCallbackQuery();
        return void show(ctx, bt(lang, 'chooseLang'), langKeyboard(true, lang));
      case 'support':
        await ctx.answerCallbackQuery();
        return void show(ctx, bt(lang, 'supportTitle'), supportKeyboard(lang));
      case 'menu': {
        await ctx.answerCallbackQuery();
        if (channel && !isAdminId(userId) && !(await membership.check(userId, channel))) return void continueFlow(ctx.chat!.id, userId, lang);
        return void show(ctx, bt(lang, 'welcome'), menuKeyboard(lang, channel));
      }
      default:
        return void ctx.answerCallbackQuery();
    }
  });
  bot.command('admin', async (ctx) => {
    if (!isAdmin(ctx)) return;
    await ctx.reply('Панель управления', { reply_markup: appButton('⚙️ Админка', 'admin') });
  });
  // /backup — бэкап базы прямо сейчас (только админ). Не чаще раза в 10 минут.
  let lastManualBackup = 0;
  bot.command('backup', async (ctx) => {
    if (!isAdmin(ctx)) return;
    if (Date.now() - lastManualBackup < 600_000) { await ctx.reply('Бэкап уже делали меньше 10 минут назад.'); return; }
    lastManualBackup = Date.now();
    await ctx.reply('⏳ Собираю бэкап…');
    try { await sendBackup(db, alerts); } catch (error) { await ctx.reply('❌ Не получилось: ' + (error as Error).message); }
  });

  // Админ ответил реплаем на уведомление поддержки → сообщение уходит пользователю в чат.
  bot.on('message:text', async (ctx, next) => {
    const replyTo = ctx.message.reply_to_message?.message_id;
    if (!replyTo || !isAdmin(ctx)) return next();
    const row = (await db.query("SELECT entity, entity_id FROM admin_messages WHERE entity IN ('ticket','order') AND chat_id=$1 AND message_id=$2", [ctx.chat.id, replyTo])).rows[0];
    if (!row) return next();
    if (row.entity === 'order') {
      // Реплай на заказ = выдать код/данные и закрыть заказ.
      try {
        const r = await setOrderStatus(db, Number(row.entity_id), String(ctx.from.id), 'done', '', ctx.message.text);
        await notifier.orderUpdated(Number(row.entity_id));
        await ctx.reply(r.changed ? '✅ Выдано, заказ выполнен' : 'Статус уже: ' + r.status, { reply_parameters: { message_id: ctx.message.message_id } });
      } catch (error) { await ctx.reply('Не удалось: ' + (error instanceof AppError ? error.code : 'ошибка')); }
      return;
    }
    try {
      const userId = await adminReply(db, Number(row.entity_id), String(ctx.from.id), ctx.message.text);
      await notifier.supportReply(userId, ctx.message.text.trim());
      await ctx.reply('✅ Отправлено', { reply_parameters: { message_id: ctx.message.message_id } });
    } catch (error) {
      await ctx.reply(error instanceof AppError && error.code === 'closed' ? 'Чат уже закрыт' : 'Не удалось отправить');
    }
  });

  // Покупатель пишет боту в личку → это сообщение в поддержку (тот же чат, что в приложении).
  bot.on(['message:text', 'message:photo'], async (ctx, next) => {
    if (ctx.chat.type !== 'private' || isAdmin(ctx) || ctx.message.text?.startsWith('/')) return next();
    const from = ctx.from;
    await saveUser(from);
    const photo = !!ctx.message.photo;
    const text = (ctx.message.text ?? ctx.message.caption ?? '').trim() || '📷 Фото';
    const result = await userMessage(db, String(from.id), text, randomUUID(), [], 'telegram', photo);
    if (result.notify) await notifier.supportMessage(result.ticketId, text);
    if (photo) {
      // Скриншот пересылаем админам: на него тоже можно ответить реплаем.
      await Promise.all(admins.map(async (chat) => {
        const copy = await bot.api.copyMessage(chat, ctx.chat.id, ctx.message.message_id, { caption: `📷 Чат №${result.ticketId} · ${from.first_name ?? ''}${from.username ? ' @' + from.username : ''}` });
        await remember('ticket', String(result.ticketId), chat, copy.message_id, true);
      }));
    }
    if (result.fresh) await ctx.reply(bt(await langOf(String(from.id)), 'supportReceived'));
  });

  /* ---------- кнопки админа ---------- */
  bot.on('callback_query:data', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
    const [action, id, code] = ctx.callbackQuery.data.split(':');
    const adminId = String(ctx.from.id);
    const names: Record<string, string> = { rc: 'Запросил код входа', rf: 'Запросил исправить данные', rx: 'Запросил исправить данные', ta: 'Зачислил чек', tr: 'Отклонить чек', tx: 'Отклонил чек', op: 'Взял заказ', od: 'Выполнил заказ', oc: 'Отменить заказ', ox: 'Отменил заказ', ap: 'Оплатил Fragment', am: 'Fragment → вручную', ar: 'Fragment: новая цена' };
    if (names[action]) void db.query("INSERT INTO admin_log (admin_id, source, action, target, details) VALUES ($1,'bot',$2,$3,$4)",
      [adminId, `bot ${names[action]}`, String(id ?? ''), { reason: code ?? '' }]).catch(() => {});
    try {
      if (action === 'ta') {
        const r = await reviewTopup(db, id, adminId, 'approved');
        await ctx.answerCallbackQuery({ text: r.changed ? 'Зачислено ✅' : 'Уже обработано: ' + r.status });
        await notifier.topupReviewed(id);
      } else if (action === 'tr') {
        const kb = new InlineKeyboard();
        for (const [key, label] of Object.entries(rejectReasons)) kb.text(label, `tx:${id}:${key}`).row();
        kb.text('↩️ Назад', `tb:${id}`);
        await ctx.editMessageReplyMarkup({ reply_markup: kb });
        await ctx.answerCallbackQuery();
      } else if (action === 'tb') {
        const card = await topupCard(id);
        if (card) await ctx.editMessageReplyMarkup({ reply_markup: card.keyboard ?? new InlineKeyboard() });
        await ctx.answerCallbackQuery();
      } else if (action === 'tx' && rejectReasons[code]) {
        const r = await reviewTopup(db, id, adminId, 'rejected', rejectReasons[code]);
        await ctx.answerCallbackQuery({ text: r.changed ? 'Отклонено' : 'Уже обработано: ' + r.status });
        await notifier.topupReviewed(id);
      } else if (action === 'rf') {
        // выбор причины: для входа — логин/пароль/аккаунт/2FA, для остальных — ID/ник
        const card = await orderCard(Number(id));
        const login = card && isLogin(card.o.input_type);
        const kb = new InlineKeyboard();
        const list = login ? ['bad_password', 'bad_login', 'no_account', 'twofa'] : ['bad_id', 'bad_username', 'no_account', 'bad_data'];
        for (const key of list) kb.text(reasonText('ru', key), `rx:${id}:${key}`).row();
        kb.text('↩️ Назад', `ob:${id}`);
        await ctx.editMessageReplyMarkup({ reply_markup: kb });
        await ctx.answerCallbackQuery();
      } else if (action === 'rx' && code) {
        await requestOrderFix(db, Number(id), adminId, code);
        await notifier.fixRequested(Number(id));
        await ctx.answerCallbackQuery({ text: 'Покупателю отправлена просьба прислать данные заново' });
        const card = await orderCard(Number(id));
        if (card) await refreshAdminCards('order', id, card);
      } else if (action === 'rc') {
        await requestLoginCode(db, Number(id));
        await notifier.codeRequested(Number(id));
        await ctx.answerCallbackQuery({ text: 'Покупателю отправлена просьба ввести код' });
        const card = await orderCard(Number(id));
        if (card) await refreshAdminCards('order', id, card);
      } else if (action === 'op' || action === 'od') {
        const r = await setOrderStatus(db, Number(id), adminId, action === 'op' ? 'processing' : 'done');
        await ctx.answerCallbackQuery({ text: r.changed ? 'Готово' : 'Статус уже: ' + r.status });
        await notifier.orderUpdated(Number(id));
      } else if (action === 'oc') {
        const kb = new InlineKeyboard();
        for (const [key, label] of Object.entries(cancelReasons)) kb.text(`${label} (вернуть деньги)`, `ox:${id}:${key}`).row();
        kb.text('↩️ Назад', `ob:${id}`);
        await ctx.editMessageReplyMarkup({ reply_markup: kb });
        await ctx.answerCallbackQuery();
      } else if ((action === 'ap' || action === 'am' || action === 'ar') && auto) {
        const orderId = Number(id);
        if (action === 'ap') {
          await ctx.answerCallbackQuery({ text: 'Оплачиваю в Fragment…' });
          const r = await auto.pay(orderId, adminId);
          if (r && r.status !== 'sent') await ctx.reply(`Заказ №${orderId}: ${esc(r.error)}`, { parse_mode: 'HTML' }).catch(() => {});
        } else if (action === 'am') {
          await auto.toManual(orderId);
          await ctx.answerCallbackQuery({ text: 'Ок, выдаёте вручную' });
        } else {
          await ctx.answerCallbackQuery({ text: 'Спрашиваю цену у Fragment…' });
          await auto.retry(orderId);
        }
      } else if (action === 'ob') {
        const card = await orderCard(Number(id));
        if (card) await ctx.editMessageReplyMarkup({ reply_markup: card.keyboard ?? new InlineKeyboard() });
        await ctx.answerCallbackQuery();
      } else if (action === 'ox' && cancelReasons[code]) {
        const r = await setOrderStatus(db, Number(id), adminId, 'cancelled', cancelReasons[code]);
        await ctx.answerCallbackQuery({ text: r.changed ? 'Отменено, деньги возвращены' : 'Статус уже: ' + r.status });
        await notifier.orderUpdated(Number(id));
      } else {
        await ctx.answerCallbackQuery();
      }
    } catch (error) {
      console.error('callback failed', (error as Error).message);
      const known: Record<string, string> = { wallet_busy: 'Предыдущий перевод ещё подтверждается — подождите минуту', job_state: 'Уже обработано, обновите карточку',
        order_closed: 'Заказ уже закрыт', autopaid: 'Fragment уже оплачен — отмена с возвратом запрещена. Проверьте перевод.' };
      await ctx.answerCallbackQuery({ text: error instanceof AppError ? (known[error.code] ?? 'Ошибка: ' + error.code) : 'Ошибка, попробуйте ещё раз', show_alert: true }).catch(() => {});
    }
  });

  bot.catch((error) => console.error('bot error:', error.message));

  const useWebhook = config.production && config.publicUrl.startsWith('https://');
  /** Аватарка из Telegram через бота (если в initData фото не пришло). Маленькая, WebP, без метаданных. */
  async function avatar(userId: string): Promise<Buffer | null> {
    const photos = await bot.api.getUserProfilePhotos(Number(userId), { limit: 1 });
    const sizes = photos.photos[0];
    if (!sizes?.length) return null;
    const size = sizes.find((x) => x.width >= 160) ?? sizes[sizes.length - 1];
    const file = await bot.api.getFile(size.file_id);
    if (!file.file_path) return null;
    const res = await fetch(`https://api.telegram.org/file/bot${config.botToken}/${file.file_path}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return sharp(Buffer.from(await res.arrayBuffer()), { limitInputPixels: 4096 * 4096 }).resize(160, 160, { fit: 'cover' }).webp({ quality: 80 }).toBuffer();
  }

  return {
    notifier,
    membership,
    avatar,
    alerts,
    setAuto(a) { auto = a; },
    autoHooks: () => ({
      async changed(id) { const card = await orderCard(id); if (card) await refreshAdminCards('order', String(id), card); },
      async orderUpdated(id) { await notifier.orderUpdated(id); },
      async alert(text, key) {
        if (key) { const last = alertedAt.get(key) ?? 0; if (Date.now() - last < 3_600_000) return; alertedAt.set(key, Date.now()); }
        await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Автовыдача', 'admin/auto') }).catch(() => {})));
      },
    }),
    mount(app) {
      if (useWebhook) app.post('/tg/webhook', express.json({ limit: '1mb' }), webhookCallback(bot, 'express', { secretToken: webhookSecret }));
    },
    async start() {
      await bot.init();
      // Рассылка, прерванная перезапуском, продолжается с того же места.
      for (const b of (await db.query("SELECT id FROM broadcasts WHERE status='sending'")).rows) void runBroadcast(b.id);
      if (config.publicUrl.startsWith('https://')) {
        safe(bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: '🛍 Дӯконча', web_app: { url: config.publicUrl } } }).then(() => {}));
      }
      const commands = {
        ru: [['start', 'Главное меню'], ['settings', 'Настройки и язык'], ['support', 'Поддержка']],
        tg: [['start', 'Менюи асосӣ'], ['settings', 'Танзимот ва забон'], ['support', 'Дастгирӣ']],
        en: [['start', 'Main menu'], ['settings', 'Settings and language'], ['support', 'Support']],
      } as const;
      for (const [code, list] of Object.entries(commands)) {
        const cmds = list.map(([command, description]) => ({ command, description }));
        await bot.api.setMyCommands(cmds, code === 'ru' ? {} : { language_code: code as 'tg' | 'en' });
      }
      // Описание бота — его видят в поиске Telegram и на экране «Начать». Русский по умолчанию + таджикский.
      const about = {
        ru: ['Дӯконча — магазин цифровых товаров в Telegram: Stars, Premium, пополнение Steam, голда Standoff 2, Robux, UC, NFT-подарки и Dushanbe Drift.',
          'Оплата Alif и DC City, каждый чек проверяет человек, если заказ не выполнен — деньги вернутся на баланс. Только 18+.', 'Stars, Premium, Steam и донат в играх · Таджикистан'],
        tg: ['Дӯконча — мағозаи молҳои рақамӣ дар Telegram: Stars, Premium, пур кардани Steam, тиллои Standoff 2, Robux, UC, тӯҳфаҳои NFT ва Dushanbe Drift.',
          'Пардохт бо Alif ва DC City, ҳар расидро одам месанҷад, агар фармоиш иҷро нашавад — пул ба бақия бармегардад. Танҳо 18+.', 'Stars, Premium, Steam ва донат дар бозиҳо · Тоҷикистон'],
      };
      for (const [lang, [a, b, short]] of Object.entries(about)) {
        const language_code = lang === 'ru' ? undefined : 'tg' as const;
        safe(bot.api.setMyDescription(`${a}\n\n${b}`, { language_code }).then(() => {}));
        safe(bot.api.setMyShortDescription(short, { language_code }).then(() => {}));
      }
      if (useWebhook) {
        await bot.api.setWebhook(config.publicUrl + '/tg/webhook', { secret_token: webhookSecret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: false });
        console.log('bot: webhook', config.publicUrl + '/tg/webhook');
      } else {
        await bot.api.deleteWebhook();
        void bot.start({ allowed_updates: ['message', 'callback_query'], onStart: (me) => console.log('bot: polling as @' + me.username) });
      }
    },
    async stop() { if (!useWebhook) await bot.stop(); },
    username: () => (bot.isInited() ? bot.botInfo.username : '') ?? '',
  };
}

