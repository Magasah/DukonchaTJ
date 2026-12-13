/** Настройки Mini App, поддержка, баннеры, профили пользователей для админа. Денег здесь нет (кроме чтения). */
import { randomUUID } from 'node:crypto';
import type { Db } from './db.ts';
import { tx } from './db.ts';
import { AppError, balance } from './store.ts';

/* ---------- настройки приложения ---------- */
export const seasons = ['default', 'winter', 'spring', 'summer', 'autumn'] as const;
export type Season = typeof seasons[number];
export type AppSettings = {
  season: Season;          // оформление для всех
  contacts: { email: string; telegram: string; channel: string; instagram: string; tiktok: string };
  /** Обязательная подписка: username канала без @ (бот должен быть в нём админом). Пусто — не требуем. */
  requiredChannel: string;
  /** Продавец для правил и подвала: ФИО / ИП, ИНН, город. */
  seller: { name: string; inn: string; city: string };
  effects: boolean;        // снег/лепестки/листья поверх экрана
  maintenance: boolean;    // режим обслуживания
  maintenanceText: string;
  supportGreeting: string; // первое сообщение помощника, пусто = стандартное
};
export const defaultApp: AppSettings = { season: 'default', effects: true, maintenance: false, maintenanceText: '', supportGreeting: '',
  contacts: { email: 'mcodetajik@gmail.com', telegram: 'vvewrix', channel: 'https://t.me/DukonchaTJ', instagram: '', tiktok: '' }, requiredChannel: 'DukonchaTJ', seller: { name: '', inn: '', city: '' } };

export async function getApp(db: Db): Promise<AppSettings> {
  const { rows } = await db.query("SELECT value FROM settings WHERE key='app'");
  const value = rows[0]?.value ?? {};
  return { ...defaultApp, ...value, contacts: { ...defaultApp.contacts, ...(value.contacts ?? {}) }, seller: { ...defaultApp.seller, ...(value.seller ?? {}) } };
}

export async function saveApp(db: Db, input: unknown): Promise<AppSettings> {
  const v = input as AppSettings;
  if (!v || !seasons.includes(v.season) || typeof v.effects !== 'boolean' || typeof v.maintenance !== 'boolean' ||
      typeof v.maintenanceText !== 'string' || v.maintenanceText.length > 500 ||
      typeof v.supportGreeting !== 'string' || v.supportGreeting.length > 500) throw new AppError(400, 'invalid');
  const c = (v.contacts ?? {}) as Record<string, unknown>;
  const str = (x: unknown, re: RegExp) => { const t = typeof x === 'string' ? x.trim() : ''; if (t && !re.test(t)) throw new AppError(400, 'contacts'); return t; };
  const url = /^https:\/\/[^\s"'<>]{4,200}$/;
  const contacts = {
    email: str(c.email, /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i), telegram: str(c.telegram, /^@?[A-Za-z][A-Za-z0-9_]{4,31}$/).replace(/^@/, ''),
    channel: str(c.channel, url), instagram: str(c.instagram, url), tiktok: str(c.tiktok, url),
  };
  const requiredChannel = str(v.requiredChannel ?? '', /^@?[A-Za-z][A-Za-z0-9_]{4,31}$/).replace(/^@/, '');
  const sl = (v.seller ?? {}) as Record<string, unknown>;
  const txt = (x: unknown, max: number) => { const t = typeof x === 'string' ? x.trim().replace(/\s+/g, ' ') : ''; if (t.length > max || /[<>]/.test(t)) throw new AppError(400, 'seller'); return t; };
  const seller = { name: txt(sl.name, 120), inn: str(sl.inn, /^\d{9,14}$/), city: txt(sl.city, 60) };
  const value: AppSettings = { season: v.season, effects: v.effects, maintenance: v.maintenance, maintenanceText: v.maintenanceText.trim(), supportGreeting: v.supportGreeting.trim(), contacts, requiredChannel, seller };
  await db.query(`INSERT INTO settings (key, value) VALUES ('app', $1) ON CONFLICT (key) DO UPDATE SET value=$1, version=settings.version+1, updated_at=now()`, [value]);
  return value;
}

/* ---------- баннеры ---------- */
const bannerPublic = 'id, title, subtitle, image, link, is_ad, advertiser';

export async function liveBanners(db: Db, season: Season) {
  const { rows } = await db.query(
    `SELECT ${bannerPublic} FROM banners
     WHERE active AND (season = 'all' OR season = $1) AND (starts_at IS NULL OR starts_at <= now()) AND (ends_at IS NULL OR ends_at > now())
     ORDER BY position, id LIMIT 10`, [season]);
  return rows;
}

export async function allBanners(db: Db) {
  return (await db.query('SELECT * FROM banners ORDER BY position, id')).rows;
}

export async function saveBanner(db: Db, id: number | null, input: Record<string, unknown>) {
  const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max ? v.trim() : null;
  const title = text(input.title, 60), subtitle = text(input.subtitle, 120), advertiser = text(input.advertiser, 80);
  const image = text(input.image, 200), link = text(input.link, 500);
  const season = String(input.season);
  const when = (v: unknown) => v === null || v === '' || v === undefined ? null : (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : undefined);
  const starts = when(input.starts_at), ends = when(input.ends_at);
  if (title === null || subtitle === null || advertiser === null || !image || link === null || starts === undefined || ends === undefined ||
      !['all', ...seasons].includes(season) || typeof input.is_ad !== 'boolean' || typeof input.active !== 'boolean' || !Number.isSafeInteger(input.position))
    throw new AppError(400, 'invalid');
  if (!/^\/(banners|seasonal|media)\/[\w./-]+$/.test(image)) throw new AppError(400, 'image');
  if (link && !/^(#\/[\w/?=&.-]*|https:\/\/[^\s"'<>]+)$/.test(link)) throw new AppError(400, 'link');
  if (input.is_ad && !advertiser) throw new AppError(400, 'advertiser');
  const values = [title, subtitle, image, link, season, input.is_ad, advertiser, starts, ends, input.active, input.position];
  if (id) {
    const { rowCount } = await db.query(`UPDATE banners SET title=$2, subtitle=$3, image=$4, link=$5, season=$6, is_ad=$7, advertiser=$8, starts_at=$9, ends_at=$10, active=$11, position=$12 WHERE id=$1`, [id, ...values]);
    if (!rowCount) throw new AppError(404, 'missing');
  } else {
    await db.query(`INSERT INTO banners (title, subtitle, image, link, season, is_ad, advertiser, starts_at, ends_at, active, position) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, values);
  }
  return allBanners(db);
}

export async function saveMedia(db: Db, content: Buffer, mime: string) {
  const id = randomUUID();
  await db.query('INSERT INTO media (id, mime, content) VALUES ($1,$2,$3)', [id, mime, content]);
  return '/media/' + id;
}

/* ---------- поддержка ---------- */
const messageFields = 'id, author, text, source, has_photo, (photo IS NOT NULL) AS image, (photo_purged_at IS NOT NULL) AS photo_gone, created_at';

export async function myTicket(db: Db, userId: string) {
  const ticket = (await db.query("SELECT id, status, created_at, unread_admin FROM support_tickets WHERE user_id=$1 ORDER BY (status='open') DESC, id DESC LIMIT 1", [userId])).rows[0];
  if (!ticket) return null;
  const messages = (await db.query(`SELECT ${messageFields} FROM support_messages WHERE ticket_id=$1 ORDER BY id`, [ticket.id])).rows;
  await db.query('UPDATE support_tickets SET unread_user=0 WHERE id=$1', [ticket.id]);
  return { ...ticket, messages };
}

/** Фото из чата: автору чата — всегда, админу — только после 2FA (проверка в app.ts). */
export async function supportPhoto(db: Db, messageId: number) {
  return (await db.query('SELECT m.photo, t.user_id FROM support_messages m JOIN support_tickets t ON t.id=m.ticket_id WHERE m.id=$1 AND m.photo IS NOT NULL', [messageId])).rows[0] as { photo: Buffer; user_id: string } | undefined;
}

/** Сообщение пользователя оператору. Открывает чат, если его нет. Возвращает, нужно ли звать админа. */
export async function userMessage(db: Db, userId: string, text: string, requestKey: string, transcript: string[] = [], source: 'app' | 'telegram' = 'app', hasPhoto = false, photo?: Buffer) {
  const clean = text.trim().slice(0, 2000) || (photo ? '📷' : '');
  if (!clean) throw new AppError(400, 'text');
  return tx(db, async (client) => {
    await client.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [userId]);
    let ticket = (await client.query("SELECT id, unread_admin FROM support_tickets WHERE user_id=$1 AND status='open'", [userId])).rows[0];
    const fresh = !ticket;
    if (!ticket) {
      ticket = (await client.query('INSERT INTO support_tickets (user_id) VALUES ($1) RETURNING id, unread_admin', [userId])).rows[0];
      // Что человек уже спрашивал у помощника — чтобы админ видел контекст.
      for (const line of transcript.slice(-6)) {
        if (typeof line === 'string' && line.trim()) await client.query("INSERT INTO support_messages (ticket_id, author, text) VALUES ($1,'system',$2)", [ticket.id, line.trim().slice(0, 500)]);
      }
    }
    const inserted = await client.query(
      `INSERT INTO support_messages (ticket_id, author, text, request_key, source, has_photo, photo) VALUES ($1,'user',$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id`, [ticket.id, clean, requestKey, source, hasPhoto || !!photo, photo ?? null]);
    if (!inserted.rowCount) return { ticketId: ticket.id as number, notify: false, fresh: false, messageId: 0 };
    await client.query('UPDATE support_tickets SET unread_admin=unread_admin+1, updated_at=now() WHERE id=$1', [ticket.id]);
    // Админу пишем при новом чате и когда он уже прочитал прошлое (не спамим на каждое сообщение).
    return { ticketId: ticket.id as number, notify: fresh || ticket.unread_admin === 0, fresh, messageId: inserted.rows[0].id as number };
  });
}

export async function closeTicket(db: Db, ticketId: number, by: string, asAdmin: boolean, userId?: string) {
  const { rows } = await db.query(
    `UPDATE support_tickets SET status='closed', closed_at=now(), closed_by=$2, updated_at=now()
     WHERE id=$1 AND status='open' ${asAdmin ? '' : 'AND user_id=$3'} RETURNING id, user_id`,
    asAdmin ? [ticketId, by] : [ticketId, by, userId]);
  if (rows[0]) await db.query("INSERT INTO support_messages (ticket_id, author, text) VALUES ($1,'system',$2)", [ticketId, asAdmin ? 'Оператор завершил чат' : 'Пользователь завершил чат']);
  return rows[0] ?? null;
}

export async function adminTickets(db: Db) {
  return (await db.query(
    `SELECT t.id, t.status, t.unread_admin, t.updated_at, t.user_id, u.first_name, u.username,
       (SELECT CASE WHEN m.photo IS NOT NULL THEN '📷 Фото' ELSE text END FROM support_messages m WHERE m.ticket_id=t.id ORDER BY id DESC LIMIT 1) AS last_text
     FROM support_tickets t JOIN users u ON u.id=t.user_id
     ORDER BY (t.status='open') DESC, t.updated_at DESC LIMIT 100`)).rows;
}

export async function adminTicket(db: Db, id: number) {
  const ticket = (await db.query(
    `SELECT t.id, t.status, t.created_at, t.user_id, u.first_name, u.username, u.lang FROM support_tickets t JOIN users u ON u.id=t.user_id WHERE t.id=$1`, [id])).rows[0];
  if (!ticket) throw new AppError(404, 'missing');
  const messages = (await db.query(`SELECT ${messageFields} FROM support_messages WHERE ticket_id=$1 ORDER BY id`, [id])).rows;
  await db.query('UPDATE support_tickets SET unread_admin=0 WHERE id=$1', [id]);
  return { ...ticket, messages, balance: await balance(db, ticket.user_id) };
}

export async function adminReply(db: Db, id: number, adminId: string, text: string) {
  const clean = text.trim().slice(0, 2000);
  if (!clean) throw new AppError(400, 'text');
  const { rows } = await db.query(`UPDATE support_tickets SET unread_user=unread_user+1, unread_admin=0, updated_at=now() WHERE id=$1 AND status='open' RETURNING user_id`, [id]);
  if (!rows[0]) throw new AppError(409, 'closed');
  await db.query("INSERT INTO support_messages (ticket_id, author, admin_id, text) VALUES ($1,'admin',$2,$3)", [id, adminId, clean]);
  return rows[0].user_id as string;
}

/**
 * Админ сам пишет покупателю (из профиля или заказа). Сообщение ложится в его чат поддержки (открывается, если закрыт),
 * а бот присылает его в Telegram — работает и без @username. Возвращает id чата.
 */
export async function adminMessageUser(db: Db, userId: string, adminId: string, text: string, orderId?: number) {
  const body = text.trim().slice(0, 2000);
  if (!body) throw new AppError(400, 'text');
  const clean = (orderId ? `Заказ №${orderId}: ` : '') + body;
  return tx(db, async (client) => {
    const user = (await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE', [userId])).rows[0];
    if (!user) throw new AppError(404, 'missing');
    let ticket = (await client.query("SELECT id FROM support_tickets WHERE user_id=$1 AND status='open'", [userId])).rows[0];
    if (!ticket) ticket = (await client.query('INSERT INTO support_tickets (user_id) VALUES ($1) RETURNING id', [userId])).rows[0];
    await client.query('UPDATE support_tickets SET unread_user=unread_user+1, unread_admin=0, updated_at=now() WHERE id=$1', [ticket.id]);
    await client.query("INSERT INTO support_messages (ticket_id, author, admin_id, text) VALUES ($1,'admin',$2,$3)", [ticket.id, adminId, clean]);
    return { ticketId: ticket.id as number, text: clean };
  });
}

/* ---------- пользователи (для админа) ---------- */
export async function searchUsers(db: Db, q: string) {
  const query = q.trim().replace(/^@/, '');
  const { rows } = await db.query(
    `SELECT u.id, u.username, u.first_name, u.last_name, u.photo_url, u.blocked, u.created_at, u.seen_at,
       COALESCE((SELECT SUM(amount) FROM ledger l WHERE l.user_id=u.id), 0)::int AS balance,
       (SELECT COUNT(*) FROM orders o WHERE o.user_id=u.id)::int AS orders
     FROM users u
     WHERE $1 = '' OR u.id::text = $1 OR lower(u.username) LIKE lower($1) || '%' OR lower(u.first_name || ' ' || u.last_name) LIKE '%' || lower($1) || '%'
     ORDER BY u.seen_at DESC LIMIT 50`, [query]);
  return rows;
}

export async function userProfile(db: Db, id: string) {
  if (!/^\d{1,15}$/.test(id)) throw new AppError(404, 'missing');
  const user = (await db.query('SELECT * FROM users WHERE id=$1', [id])).rows[0];
  if (!user) throw new AppError(404, 'missing');
  const [bal, topups, orders, ledger, tickets, totals] = await Promise.all([
    balance(db, id),
    db.query('SELECT id, amount, fee, pay_amount, method_name, status, reason, created_at, submitted_at, reviewed_at FROM topups WHERE user_id=$1 AND status<>\'expired\' ORDER BY created_at DESC LIMIT 50', [id]),
    db.query('SELECT id, kind, units, recipient, title, price, cost, profit, status, cancel_reason, created_at FROM orders WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [id]),
    db.query('SELECT id, amount, kind, note, created_at, created_by FROM ledger WHERE user_id=$1 ORDER BY id DESC LIMIT 100', [id]),
    db.query('SELECT id, status, updated_at FROM support_tickets WHERE user_id=$1 ORDER BY id DESC LIMIT 20', [id]),
    db.query(`SELECT COALESCE(SUM(amount) FILTER (WHERE kind='topup'),0)::int AS topped,
                     COALESCE(-SUM(amount) FILTER (WHERE kind='order'),0)::int - COALESCE(SUM(amount) FILTER (WHERE kind='refund'),0)::int AS spent
              FROM ledger WHERE user_id=$1`, [id]),
  ]);
  const coins = (await db.query('SELECT COALESCE(SUM(amount),0)::int AS b FROM coin_ledger WHERE user_id=$1', [id])).rows[0].b as number;
  return { user, balance: bal, coins, topups: topups.rows, orders: orders.rows, ledger: ledger.rows, tickets: tickets.rows, totals: totals.rows[0] };
}

export async function setBlocked(db: Db, id: string, blocked: boolean, reason: string) {
  const { rowCount } = await db.query('UPDATE users SET blocked=$2, block_reason=$3 WHERE id=$1', [id, blocked, blocked ? reason.slice(0, 200) : '']);
  if (!rowCount) throw new AppError(404, 'missing');
}

export async function setNote(db: Db, id: string, note: string) {
  await db.query('UPDATE users SET admin_note=$2 WHERE id=$1', [id, note.slice(0, 1000)]);
}

/* ---------- отзывы ---------- */
/** Имя для публичного отзыва: «Муҳаммад М.» — без username и фамилии полностью. */
const publicName = `trim(u.first_name || ' ' || CASE WHEN u.last_name <> '' THEN left(u.last_name, 1) || '.' ELSE '' END)`;

export async function addReview(db: Db, userId: string, orderId: number, rating: unknown, text: unknown) {
  if (!Number.isSafeInteger(rating) || (rating as number) < 1 || (rating as number) > 5) throw new AppError(400, 'rating');
  const clean = typeof text === 'string' ? text.trim().slice(0, 1000) : '';
  const order = (await db.query('SELECT id, status, title, category_id, kind FROM orders WHERE id=$1 AND user_id=$2', [orderId, userId])).rows[0];
  if (!order) throw new AppError(404, 'missing');
  if (order.status !== 'done') throw new AppError(409, 'not_done');
  const { rows } = await db.query(
    `INSERT INTO reviews (order_id, user_id, rating, text, title, category_id, kind) VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (order_id) DO NOTHING RETURNING id`, [orderId, userId, rating, clean, order.title, order.category_id, order.kind]);
  if (!rows[0]) throw new AppError(409, 'duplicate');
  return rows[0].id as number;
}

export async function skipReview(db: Db, userId: string, orderId: number) {
  await db.query('UPDATE orders SET review_skipped=true WHERE id=$1 AND user_id=$2', [orderId, userId]);
}

/** Последний выполненный заказ без отзыва (за 14 дней) — для окна «Оцените покупку». */
export async function pendingReview(db: Db, userId: string) {
  return (await db.query(
    `SELECT o.id, o.title, o.kind, (SELECT icon FROM categories c WHERE c.id=o.category_id) AS icon FROM orders o
     WHERE o.user_id=$1 AND o.status='done' AND NOT o.review_skipped AND o.updated_at > now() - interval '14 days'
       AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.order_id=o.id) ORDER BY o.updated_at DESC LIMIT 1`, [userId])).rows[0] ?? null;
}

export async function publicReviews(db: Db, category?: string) {
  const filter = category ? 'AND r.category_id = $1' : '';
  const params = category ? [category] : [];
  const [stats, items] = await Promise.all([
    db.query(`SELECT COUNT(*)::int AS count, COALESCE(ROUND(AVG(rating)::numeric, 2), 0)::float AS avg,
                COUNT(*) FILTER (WHERE rating=5)::int AS r5, COUNT(*) FILTER (WHERE rating=4)::int AS r4, COUNT(*) FILTER (WHERE rating=3)::int AS r3,
                COUNT(*) FILTER (WHERE rating=2)::int AS r2, COUNT(*) FILTER (WHERE rating=1)::int AS r1
              FROM reviews r WHERE NOT hidden ${filter}`, params),
    db.query(`SELECT r.id, r.rating, r.text, r.title, r.admin_reply, r.created_at, ${publicName} AS name, u.photo_url
              FROM reviews r JOIN users u ON u.id=r.user_id WHERE NOT r.hidden ${filter} ORDER BY r.created_at DESC LIMIT 50`, params),
  ]);
  return { ...stats.rows[0], items: items.rows };
}

export async function adminReviews(db: Db) {
  return (await db.query(`SELECT r.*, u.first_name, u.username FROM reviews r JOIN users u ON u.id=r.user_id ORDER BY r.created_at DESC LIMIT 200`)).rows;
}

export async function moderateReview(db: Db, id: number, b: Record<string, unknown>) {
  if (typeof b.hidden !== 'boolean' || typeof b.admin_reply !== 'string' || b.admin_reply.length > 1000) throw new AppError(400, 'invalid');
  const { rowCount } = await db.query('UPDATE reviews SET hidden=$2, admin_reply=$3 WHERE id=$1', [id, b.hidden, b.admin_reply.trim()]);
  if (!rowCount) throw new AppError(404, 'missing');
  return adminReviews(db);
}

/* ---------- быстрые ответы поддержки ---------- */
export type QuickReply = { title: string; ru: string; tj: string; en: string };
export const defaultQuickReplies: QuickReply[] = [
  { title: 'Проверяем', ru: 'Салом, {name}! Проверяем, ответим в течение 5–10 минут.', tj: 'Салом, {name}! Месанҷем, дар давоми 5–10 дақиқа ҷавоб медиҳем.', en: 'Hi {name}! We are checking, we will reply within 5–10 minutes.' },
  { title: 'Деньги зачислены', ru: 'Деньги зачислены, проверьте баланс 🙌', tj: 'Пул ворид шуд, бақияро санҷед 🙌', en: 'The money has been credited, check your balance 🙌' },
  { title: 'Заказ выполнен', ru: 'Заказ выполнен ✅ Проверьте, пожалуйста, и напишите, если что-то не так.', tj: 'Фармоиш иҷро шуд ✅ Лутфан санҷед ва агар чизе нодуруст бошад, нависед.', en: 'Your order is done ✅ Please check and let us know if anything is wrong.' },
  { title: 'Нужен скрин перевода', ru: 'Пришлите, пожалуйста, скриншот перевода, где видны дата, сумма и получатель.', tj: 'Лутфан скриншоти интиқолро фиристед, ки сана, маблағ ва гиранда намоён бошанд.', en: 'Please send a screenshot of the transfer showing the date, amount and recipient.' },
  { title: 'Чек не найден', ru: 'Перевод с таким чеком мы не нашли. Проверьте, что отправили на реквизиты из приложения, и пришлите выписку из банка.', tj: 'Интиқол бо ин расид ёфт нашуд. Санҷед, ки ба реквизитҳои барнома фиристодед, ва хулосаи бонкро фиристед.', en: 'We could not find a transfer matching this receipt. Check that you paid to the details shown in the app and send a bank statement.' },
  { title: 'Неверный ник/ID', ru: 'Похоже, получатель указан неверно. Проверьте @username или ID и оформите заказ заново — деньги уже вернулись на баланс.', tj: 'Ба назар мерасад, гиранда нодуруст аст. @username ё ID-ро санҷед ва фармоишро аз нав диҳед — пул ба бақия баргашт.', en: 'It looks like the recipient is wrong. Check the @username or ID and place the order again — the money is back on your balance.' },
  { title: 'Нужен код входа', ru: 'Мы запросили код входа — он пришёл вам в приложение. Откройте заказ и введите код.', tj: 'Мо коди вурудро пурсидем — он ба барнома омад. Фармоишро кушоед ва кодро ворид кунед.', en: 'We requested a login code — open your order in the app and enter the code.' },
  { title: 'Спасибо', ru: 'Спасибо, что выбрали Дӯконча! Будем рады отзыву ⭐️', tj: 'Ташаккур, ки Дӯкончаро интихоб кардед! Аз фикри шумо шод мешавем ⭐️', en: 'Thank you for choosing Dukoncha! We would love a review ⭐️' },
];
export async function getQuickReplies(db: Db): Promise<QuickReply[]> {
  const row = (await db.query("SELECT value FROM settings WHERE key='quick_replies'")).rows[0];
  return Array.isArray(row?.value) ? row.value : defaultQuickReplies;
}
export async function saveQuickReplies(db: Db, list: unknown): Promise<QuickReply[]> {
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  if (!Array.isArray(list) || list.length > 30) throw new AppError(400, 'quick_replies');
  const clean = list.map((x) => ({ title: str(x?.title, 40), ru: str(x?.ru, 1000), tj: str(x?.tj, 1000), en: str(x?.en, 1000) }));
  if (clean.some((x) => !x.title || !x.ru)) throw new AppError(400, 'quick_replies');
  await db.query(`INSERT INTO settings (key, value) VALUES ('quick_replies', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(clean)]);
  return clean;
}
