import { Bot, InlineKeyboard, InputFile, webhookCallback, type Context } from 'grammy';
import { createHash } from 'node:crypto';
import express, { type Express } from 'express';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { esc, tjs } from './money.ts';
import { safe, type Notifier } from './notify.ts';
import { balance, reviewTopup, setOrderStatus, AppError } from './store.ts';
import { adminReply, userMessage } from './features.ts';
import { randomUUID } from 'node:crypto';
import { upsertUser } from './store.ts';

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

export type BotHandle = { notifier: Notifier; mount(app: Express): void; start(): Promise<void>; stop(): Promise<void>; username(): string };

export function createBot(db: Db, config: Config): BotHandle {
  const bot = new Bot(config.botToken);
  const admins = [...config.adminIds];
  const isAdmin = (ctx: Context) => !!ctx.from && config.adminIds.has(String(ctx.from.id));
  const webhookSecret = createHash('sha256').update('wh:' + config.sessionSecret).digest('hex').slice(0, 48);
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

  async function orderCard(id: number) {
    const o = (await db.query(`SELECT o.*, u.first_name, u.username, c.input_label, c.input_type, c.delivery AS delivery_mode
      FROM orders o JOIN users u ON u.id=o.user_id LEFT JOIN categories c ON c.id=o.category_id WHERE o.id=$1`, [id])).rows[0];
    if (!o) return null;
    const recipient = o.kind === 'steam' ? `Логин Steam: <code>${esc(o.recipient)}</code>`
      : o.kind === 'product' ? (o.input_type === 'none' ? 'Выдача: <b>код</b> — ответьте реплаем на это сообщение кодом' : `${esc(o.input_label || 'Получатель')}: <code>${o.input_type === 'tg_username' ? '@' : ''}${esc(o.recipient)}</code>`)
      : `Получатель: <code>@${esc(o.recipient)}</code>`;
    const text = [
      `${kindIcon[o.kind]} <b>Заказ №${o.id}</b> · ${statusText[o.status]}`, '',
      `<b>${esc(o.title)}</b>`, recipient,
      `Оплачено: <b>${tjs(o.price)}</b> · закупка ${tjs(o.cost)} · прибыль ${tjs(o.profit)}`,
      `Покупатель: ${who(o)}`,
      o.cancel_reason ? `Причина: ${esc(o.cancel_reason)}` : '',
      o.delivery ? `Выдано: <tg-spoiler>${esc(o.delivery)}</tg-spoiler>` : '',
      o.delivery_mode === 'code' && ['paid', 'processing'].includes(o.status) ? '\n<i>Чтобы выдать код, ответьте на это сообщение текстом кода.</i>' : '',
    ].filter(Boolean).join('\n');
    const keyboard = new InlineKeyboard();
    if (o.status === 'paid') keyboard.text('🔵 Взял в работу', `op:${o.id}`).row();
    if (['paid', 'processing'].includes(o.status)) {
      if (o.delivery_mode !== 'code') keyboard.text('✅ Выполнен', `od:${o.id}`);
      keyboard.text('❌ Отменить', `oc:${o.id}`);
    }
    return { o, text, keyboard: ['paid', 'processing'].includes(o.status) ? keyboard : undefined };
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

  async function tellUser(userId: string, text: string, path = '') {
    try {
      await bot.api.sendMessage(userId, text, { parse_mode: 'HTML', reply_markup: appButton('Открыть Дӯконча', path) });
    } catch (error) {
      console.warn('user not reachable', userId, (error as Error).message);
    }
  }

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
    },
    async topupReviewed(id) {
      const card = await topupCard(id);
      if (!card) return;
      await refreshAdminCards('topup', id, card);
      if (card.t.status === 'approved') {
        const bal = await balance(db, card.t.user_id);
        await tellUser(card.t.user_id, `✅ Баланс пополнен на <b>${tjs(card.t.amount)}</b>\nТеперь на балансе: <b>${tjs(bal)}</b>`, '');
      } else if (card.t.status === 'rejected') {
        await tellUser(card.t.user_id, `❌ Пополнение на ${tjs(card.t.amount)} не подтверждено.\nПричина: ${esc(card.t.reason)}\n\nЕсли это ошибка — напишите в поддержку.`, 'wallet');
      }
    },
    async orderCreated(id) {
      const card = await orderCard(id);
      if (!card) return;
      await Promise.all(admins.map(async (chat) => {
        const sent = await bot.api.sendMessage(chat, card.text, { parse_mode: 'HTML', reply_markup: card.keyboard });
        await remember('order', String(id), chat, sent.message_id, false);
      }));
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
    async supportReply(userId, text) {
      await tellUser(userId, `💬 <b>Ответ поддержки</b>\n\n${esc(text)}`, 'support');
    },
    async balanceAdjusted(userId, amount, note) {
      const bal = await balance(db, userId);
      await tellUser(userId, `${amount > 0 ? '🎁 Начислено' : '➖ Списано'} <b>${tjs(Math.abs(amount))}</b>\n${esc(note)}\nБаланс: <b>${tjs(bal)}</b>`, 'wallet');
    },
    async reviewCreated(id) {
      const r = (await db.query('SELECT r.*, u.first_name, u.username FROM reviews r JOIN users u ON u.id=r.user_id WHERE r.id=$1', [id])).rows[0];
      if (!r) return;
      const text = `${'⭐️'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)} <b>Новый отзыв</b>\n${esc(r.title)}\n${who(r)}${r.text ? `\n\n«${esc(r.text)}»` : ''}`;
      await Promise.all(admins.map((chat) => bot.api.sendMessage(chat, text, { parse_mode: 'HTML', reply_markup: appButton('Отзывы', 'admin/reviews') })));
    },
    async orderUpdated(id) {
      const card = await orderCard(id);
      if (!card) return;
      await refreshAdminCards('order', String(id), card);
      const o = card.o;
      if (o.status === 'processing') await tellUser(o.user_id, `🔵 Заказ №${o.id} взят в работу\n${esc(o.title)}`, `order/${o.id}`);
      if (o.status === 'done') await tellUser(o.user_id, `✅ Заказ №${o.id} выполнен!\n${esc(o.title)}${o.delivery ? `\n\nВаш код / данные:\n<code>${esc(o.delivery)}</code>` : ''}\n\nСпасибо за покупку 🙌 Оцените нас — это 10 секунд ⭐️`, `order/${o.id}`);
      if (o.status === 'cancelled') await tellUser(o.user_id, `❌ Заказ №${o.id} отменён: ${esc(o.cancel_reason)}\n${tjs(o.price)} вернулись на баланс.`, `order/${o.id}`);
    },
  };

  /* ---------- команды ---------- */
  bot.command('start', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    await ctx.reply(
      '<b>Дӯконча</b> — Telegram Stars, Premium и пополнение Steam.\n\nПополните баланс переводом с карты или кошелька, а заказ мы выполним быстро и вручную.',
      { parse_mode: 'HTML', reply_markup: appButton('🛍 Открыть магазин') });
  });
  bot.command('support', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    await ctx.reply('💬 Напишите вопрос прямо сюда — оператор ответит в этом чате. Можно прислать скриншот.\n\nБыстрые ответы — в приложении: Поддержка.',
      { reply_markup: appButton('Открыть поддержку', 'support') });
  });
  bot.command('admin', async (ctx) => {
    if (!isAdmin(ctx)) return;
    await ctx.reply('Панель управления', { reply_markup: appButton('⚙️ Админка', 'admin') });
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
    await upsertUser(db, { id: String(from.id), username: from.username ?? '', firstName: from.first_name ?? '', lastName: from.last_name ?? '', photoUrl: '', languageCode: from.language_code ?? '', isPremium: from.is_premium === true });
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
    if (result.fresh) await ctx.reply('✅ Передали в поддержку. Ответ придёт сюда, обычно за 5–15 минут.');
  });

  /* ---------- кнопки админа ---------- */
  bot.on('callback_query:data', async (ctx) => {
    if (!isAdmin(ctx)) return ctx.answerCallbackQuery({ text: 'Нет доступа', show_alert: true });
    const [action, id, code] = ctx.callbackQuery.data.split(':');
    const adminId = String(ctx.from.id);
    const names: Record<string, string> = { ta: 'Зачислил чек', tr: 'Отклонить чек', tx: 'Отклонил чек', op: 'Взял заказ', od: 'Выполнил заказ', oc: 'Отменить заказ', ox: 'Отменил заказ' };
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
      await ctx.answerCallbackQuery({ text: error instanceof AppError ? 'Ошибка: ' + error.code : 'Ошибка, попробуйте ещё раз', show_alert: true }).catch(() => {});
    }
  });

  bot.catch((error) => console.error('bot error:', error.message));

  const useWebhook = config.production && config.publicUrl.startsWith('https://');
  return {
    notifier,
    mount(app) {
      if (useWebhook) app.post('/tg/webhook', express.json({ limit: '1mb' }), webhookCallback(bot, 'express', { secretToken: webhookSecret }));
    },
    async start() {
      await bot.init();
      if (config.publicUrl.startsWith('https://')) {
        safe(bot.api.setChatMenuButton({ menu_button: { type: 'web_app', text: 'Магазин', web_app: { url: config.publicUrl } } }).then(() => {}));
      }
      await bot.api.setMyCommands([{ command: 'start', description: 'Открыть магазин' }, { command: 'support', description: 'Написать в поддержку' }]);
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

