import { randomUUID } from 'node:crypto';
import type { Db, Tx } from './db.ts';
import { tx } from './db.ts';
import { defaultPricing, quote, type Kind, type Pricing } from './pricing.ts';
import { cleanInput, cleanSecret, lockProductForOrder, loginTypes, type InputType } from './catalog.ts';
import { open as openBox, seal } from './secretbox.ts';
import { feeFromCoins, getCoinSettings, onOrderCancelled, onOrderDone, serviceFee, spendOnOrder } from './coins.ts';

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, extra: Record<string, unknown> = {}) {
    super(code);
    this.status = status; this.code = code; this.extra = extra;
  }
}

/* ---------- пользователи и баланс ---------- */

export async function upsertUser(db: Db, u: { id: string; username: string; firstName: string; lastName: string; photoUrl: string; languageCode?: string; isPremium?: boolean }) {
  await db.query(
    `INSERT INTO users (id, username, first_name, last_name, photo_url, language_code, is_premium, lang) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (id) DO UPDATE SET username=$2, first_name=$3, last_name=$4, photo_url=COALESCE(NULLIF($5, ''), users.photo_url), language_code=$6, is_premium=$7, seen_at=now()`,
    [u.id, u.username, u.firstName, u.lastName, u.photoUrl, u.languageCode ?? '', !!u.isPremium, u.languageCode === 'tg' ? 'tj' : 'ru']);
}

// Фото приходит только из Mini App (initData). Бот его не знает и шлёт пустое — пустое не затирает сохранённое.

/** Блокировка строки пользователя: все денежные операции одного человека идут строго по очереди. */
export async function lockUser(client: Tx, userId: string, byAdmin = false) {
  const row = await client.query('SELECT blocked FROM users WHERE id=$1 FOR UPDATE', [userId]);
  if (!row.rowCount) throw new AppError(404, 'user');
  if (row.rows[0].blocked && !byAdmin) throw new AppError(403, 'blocked');
}

export async function balance(q: Db | Tx, userId: string): Promise<number> {
  const { rows } = await q.query('SELECT COALESCE(SUM(amount),0)::int AS b FROM ledger WHERE user_id=$1', [userId]);
  return rows[0].b;
}

/* ---------- настройки и цены ---------- */

export async function getPricing(q: Db | Tx): Promise<Pricing> {
  const { rows } = await q.query("SELECT value, version FROM settings WHERE key='pricing'");
  return rows[0] ? { ...defaultPricing, ...rows[0].value, version: rows[0].version } : defaultPricing;
}

export async function savePricing(db: Db, value: Omit<Pricing, 'version'>, expectedVersion: number): Promise<Pricing> {
  return tx(db, async (client) => {
    const current = await getPricing(client);
    if (current.version !== expectedVersion) throw new AppError(409, 'conflict');
    const { rows } = await client.query(
      `INSERT INTO settings (key, value, version) VALUES ('pricing', $1, 2)
       ON CONFLICT (key) DO UPDATE SET value=$1, version=settings.version+1, updated_at=now() RETURNING version`, [value]);
    return { ...value, version: rows[0].version };
  });
}

/* ---------- реквизиты ---------- */

export type Method = {
  id: string; name: string; logo: string; details: string; recipient: string; app_link: string; note: string;
  status: 'active' | 'paused' | 'hidden'; fee_bps: number; min_amount: number; paused_text: string; position: number;
};

/** Для покупателя — все, кроме скрытых (приостановленные показываем серыми). Для админа — все. */
export async function methods(q: Db | Tx, forBuyer = true): Promise<Method[]> {
  const { rows } = await q.query(`SELECT * FROM payment_methods ${forBuyer ? "WHERE status <> 'hidden'" : ''} ORDER BY position, id`);
  return rows;
}

/** Комиссия банка на пополнение: 1% (100 bps) со 100 TJS = 1 TJS, с 10 TJS = 0,10 TJS. Округление вверх. */
export const topupFee = (amount: number, feeBps: number) => Math.ceil(amount * feeBps / 10_000);

export function appLink(link: string, amount: number): string {
  if (!link) return '';
  const value = `${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`;
  return link.replaceAll('{amount}', value);
}

/* ---------- пополнение ---------- */

const topupFields = `id, amount, fee, pay_amount, method_id, method_name, details, recipient, status, reason, created_at, submitted_at, reviewed_at,
  (receipt IS NOT NULL) AS has_receipt, (SELECT logo FROM payment_methods m WHERE m.id = method_id) AS logo`;

export async function openTopup(q: Db | Tx, userId: string) {
  const { rows } = await q.query(`SELECT ${topupFields} FROM topups WHERE user_id=$1 AND status IN ('draft','pending')`, [userId]);
  return rows[0] ?? null;
}

export async function createTopup(db: Db, userId: string, amount: number, methodId: string, requestKey: string) {
  if (!Number.isSafeInteger(amount) || amount < 100 || amount > 100_000_000) throw new AppError(400, 'amount');
  return tx(db, async (client) => {
    await lockUser(client, userId);
    const same = await client.query(`SELECT ${topupFields} FROM topups WHERE user_id=$1 AND request_key=$2`, [userId, requestKey]);
    if (same.rows[0]) return same.rows[0];
    const open = await openTopup(client, userId);
    if (open?.status === 'pending') throw new AppError(409, 'topup_pending');
    // Старый черновик (не отправили чек) заменяем новым — человек передумал с суммой/банком.
    if (open) await client.query("UPDATE topups SET status='expired' WHERE id=$1 AND status='draft'", [open.id]);
    const method = (await client.query("SELECT * FROM payment_methods WHERE id=$1 AND status <> 'hidden'", [methodId])).rows[0] as Method | undefined;
    if (!method) throw new AppError(400, 'method');
    if (method.status === 'paused') throw new AppError(409, 'method_paused');
    if (amount < method.min_amount) throw new AppError(400, 'min_amount', { min: method.min_amount });
    const fee = topupFee(amount, method.fee_bps);
    const { rows } = await client.query(
      `INSERT INTO topups (id, user_id, amount, fee, pay_amount, method_id, method_name, details, recipient, status, request_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'draft',$10) RETURNING ${topupFields}`,
      [randomUUID(), userId, amount, fee, amount + fee, method.id, method.name, method.details, method.recipient, requestKey]);
    return rows[0];
  });
}

export async function cancelDraft(db: Db, userId: string, topupId: string) {
  const { rowCount } = await db.query("UPDATE topups SET status='expired' WHERE id=$1 AND user_id=$2 AND status='draft'", [topupId, userId]);
  if (!rowCount) throw new AppError(409, 'state');
}

/**
 * Порог похожести чеков (бит из 1024). Замер: тот же скриншот, пересжатый в JPEG (так пересылает Telegram), — до 18 бит;
 * разные переводы в одном банке — от 43. Сильно уменьшенный или обрезанный чек может пройти без предупреждения — поэтому админ
 * всё равно сверяет время и номер операции в банке.
 */
export const SIMILAR_RECEIPT = 26;

export type ReceiptPrint = { image: Buffer; sha256: Buffer; phash: string };

/**
 * Чек к заявке. Защита от повторного чека:
 *  1) тот же файл уже висит на другой живой заявке (ждёт или зачислена) — отказ (уникальный индекс, без гонок);
 *  2) похожая картинка (пересохранили, обрезали, сделали скриншот скриншота) — пропускаем, но админ видит предупреждение
 *     со ссылкой на прошлую заявку и расстоянием. Решает человек: разные переводы в одном банке тоже похожи.
 */
export async function attachReceipt(db: Db, userId: string, topupId: string, print: ReceiptPrint) {
  const similar = (await db.query(
    `SELECT id, bit_count(receipt_phash # $2::bit(1024))::int AS distance FROM topups
     WHERE receipt_phash IS NOT NULL AND id <> $1 AND status IN ('pending','approved','rejected') AND submitted_at > now() - interval '180 days'
     ORDER BY distance LIMIT 1`, [topupId, print.phash])).rows[0];
  const near = similar && similar.distance <= SIMILAR_RECEIPT ? similar : null;
  let rows;
  try {
    ({ rows } = await db.query(
      `UPDATE topups SET receipt=$3, receipt_sha256=$4, receipt_phash=$5::bit(1024), receipt_similar=$6, receipt_distance=$7, status='pending', submitted_at=now()
       WHERE id=$1 AND user_id=$2 AND status='draft' RETURNING ${topupFields}`,
      [topupId, userId, print.image, print.sha256, print.phash, near?.id ?? null, near?.distance ?? null]));
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new AppError(409, 'receipt_duplicate');
    throw error;
  }
  if (!rows[0]) {
    const current = await db.query('SELECT status FROM topups WHERE id=$1 AND user_id=$2', [topupId, userId]);
    if (current.rows[0]?.status === 'pending') return (await openTopup(db, userId));  // повтор после сворачивания — уже отправлено
    throw new AppError(409, 'state');
  }
  return rows[0];
}

/** Решение админа. Атомарно: статус меняется один раз, деньги зачисляются один раз. */
export async function reviewTopup(db: Db, topupId: string, adminId: string, decision: 'approved' | 'rejected', reason = '') {
  return tx(db, async (client) => {
    const found = await client.query('SELECT user_id FROM topups WHERE id=$1', [topupId]);
    if (!found.rows[0]) throw new AppError(404, 'missing');
    await lockUser(client, found.rows[0].user_id, true);
    const { rows } = await client.query(
      `UPDATE topups SET status=$2, reason=$3, reviewed_by=$4, reviewed_at=now()
       WHERE id=$1 AND status='pending' RETURNING id, user_id, amount, status`, [topupId, decision, reason.slice(0, 300), adminId]);
    if (!rows[0]) {
      const now = await client.query('SELECT status FROM topups WHERE id=$1', [topupId]);
      return { changed: false, status: now.rows[0].status as string };
    }
    if (decision === 'approved') {
      await client.query("INSERT INTO ledger (user_id, amount, kind, topup_id, created_by) VALUES ($1,$2,'topup',$3,$4)",
        [rows[0].user_id, rows[0].amount, topupId, adminId]);
    }
    return { changed: true, status: decision as string };
  });
}

/* ---------- заказы ---------- */

const orderFields = `id, kind, units, recipient, title, price, coins, fee, fee_coins, status, cancel_reason, created_at, updated_at, product_id, category_id, delivery,
  (SELECT icon FROM categories c WHERE c.id = orders.category_id) AS icon,
  (SELECT redeem_url FROM categories c WHERE c.id = orders.category_id) AS redeem_url,
  (SELECT rating FROM reviews r WHERE r.order_id = orders.id) AS my_rating,
  (SELECT input_type FROM categories c WHERE c.id = orders.category_id) AS input_type,
  (code_requested_at IS NOT NULL AND code_submitted_at IS NULL AND status IN ('paid','processing') AND secret_wiped_at IS NULL) AS code_needed,
  (code_submitted_at IS NOT NULL) AS code_sent,
  (fix_requested_at IS NOT NULL AND fix_submitted_at IS NULL AND status IN ('paid','processing')) AS fix_needed, fix_reason,
  CASE WHEN fix_requested_at IS NOT NULL AND fix_submitted_at IS NULL THEN fix_requested_at + interval '24 hours' END AS fix_deadline,
  (fix_submitted_at IS NOT NULL AND fix_submitted_at >= COALESCE(fix_requested_at, fix_submitted_at)) AS fix_sent,
  (SELECT ingame_handoff FROM categories c WHERE c.id = orders.category_id) AS handoff, ready_at`;
const titles: Record<Kind, (n: number) => string> = {
  stars: (n) => `${n.toLocaleString('ru-RU')} Telegram Stars`,
  premium: (n) => `Telegram Premium · ${n} мес.`,
  steam: (n) => `Пополнение Steam · ${n.toLocaleString('ru-RU')} ₽`,
};

export function cleanRecipient(kind: Kind, raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const value = raw.trim().replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, '');
  if (kind === 'steam') return /^[A-Za-z0-9_.-]{2,64}$/.test(value) ? value : null;
  return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(value) ? value : null;
}

/**
 * Сервисный сбор заказа: сумма и чем платим. Цена товара всегда деньгами; сбор — деньгами или батарейкой (танга).
 * Клиент, который показывал цену (expectedPrice), обязан показать и сбор (expectedFee) — иначе 409, без списаний.
 */
async function orderFee(client: Tx, userId: string, price: number, input: { expectedPrice?: unknown; expectedFee?: unknown; feeCoins?: unknown }) {
  const fee = serviceFee(await getCoinSettings(client), price);
  if (input.expectedPrice !== undefined && fee > 0 && input.expectedFee !== fee) throw new AppError(409, 'price', { price, fee });
  const coins = await feeFromCoins(client, userId, input.feeCoins, fee);
  return { fee, coins, money: fee - coins };
}

/** Создание заказа = списание с баланса в одной транзакции. Цена считается на сервере. */
export async function createOrder(db: Db, userId: string, input: { kind: unknown; units: unknown; recipient: unknown; requestKey: string; expectedPrice?: unknown; expectedFee?: unknown; productId?: unknown; secret?: unknown; feeCoins?: unknown }) {
  if (input.kind === 'product') return createProductOrder(db, userId, input);
  const kind = input.kind as Kind;
  if (!['stars', 'premium', 'steam'].includes(kind)) throw new AppError(400, 'kind');
  const units = input.units as number;
  const recipient = cleanRecipient(kind, input.recipient);
  if (!recipient) throw new AppError(400, 'recipient');
  return tx(db, async (client) => {
    await lockUser(client, userId);
    const same = await client.query(`SELECT ${orderFields} FROM orders WHERE user_id=$1 AND request_key=$2`, [userId, input.requestKey]);
    if (same.rows[0]) return { order: same.rows[0], replay: true };
    const pricing = await getPricing(client);
    const q = Number.isSafeInteger(units) ? quote(pricing, kind, units) : null;
    if (!q) throw new AppError(400, 'units');
    // Цена изменилась, пока человек смотрел на экран — показываем новую, ничего не списываем.
    if (input.expectedPrice !== undefined && input.expectedPrice !== q.price) throw new AppError(409, 'price', { price: q.price });
    const fee = await orderFee(client, userId, q.price, input);
    const pay = q.price + fee.money;   // цена товара — всегда деньгами
    const have = await balance(client, userId);
    if (have < pay) throw new AppError(402, 'balance', { price: pay, balance: have, missing: pay - have });
    const { rows } = await client.query(
      `INSERT INTO orders (user_id, kind, units, recipient, title, price, cost, bank_fee, profit, pricing_version, status, request_key, fee, fee_coins)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'paid',$11,$12,$13) RETURNING ${orderFields}`,
      [userId, kind, units, recipient, titles[kind](units), q.price, q.cost, q.bankFee, q.profit + fee.money, q.version, input.requestKey, fee.fee, fee.coins]);
    await client.query("INSERT INTO ledger (user_id, amount, kind, order_id) VALUES ($1,$2,'order',$3)", [userId, -pay, rows[0].id]);
    await spendOnOrder(client, userId, rows[0].id, fee.coins);
    return { order: rows[0], replay: false };
  });
}

/** Заказ товара каталога: остаток уменьшается в той же транзакции, что и списание денег. */
async function createProductOrder(db: Db, userId: string, input: { recipient: unknown; requestKey: string; expectedPrice?: unknown; expectedFee?: unknown; productId?: unknown; secret?: unknown; feeCoins?: unknown }) {
  const productId = Number.isSafeInteger(input.productId) ? input.productId as number : 0;
  return tx(db, async (client) => {
    await lockUser(client, userId);
    const same = await client.query(`SELECT ${orderFields} FROM orders WHERE user_id=$1 AND request_key=$2`, [userId, input.requestKey]);
    if (same.rows[0]) return { order: same.rows[0], replay: true };
    const { product, category, price } = await lockProductForOrder(client, productId);
    const recipient = cleanInput(category.input_type, input.recipient);
    if (recipient === null) throw new AppError(400, 'recipient');
    // «Через вход»: пароль сразу шифруем, в открытом виде он нигде не хранится и не логируется.
    const secret = cleanSecret(category.input_type, input.secret);
    if (secret === null || (secret && secret === recipient)) throw new AppError(400, 'secret');   // пароль = логин — явно ошибка
    const secretBox = loginTypes.includes(category.input_type) && secret ? seal(secret, 'order-secret') : null;
    if (input.expectedPrice !== undefined && input.expectedPrice !== price.price) throw new AppError(409, 'price', { price: price.price });
    const fee = await orderFee(client, userId, price.price, input);
    const pay = price.price + fee.money;
    const have = await balance(client, userId);
    if (have < pay) throw new AppError(402, 'balance', { price: pay, balance: have, missing: pay - have });
    const restock = product.stock !== null;
    await client.query('UPDATE products SET stock = CASE WHEN stock IS NULL THEN NULL ELSE stock - 1 END, sold = sold + 1 WHERE id=$1', [product.id]);
    const pricing = await getPricing(client);
    const { rows } = await client.query(
      `INSERT INTO orders (user_id, kind, units, recipient, title, price, cost, bank_fee, profit, pricing_version, status, request_key, product_id, category_id, restock, secret_box, fee, fee_coins)
       VALUES ($1,'product',$2,$3,$4,$5,$6,$7,$8,$9,'paid',$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [userId, product.units ?? 1, recipient, `${category.title} · ${product.title}`, price.price, price.cost, price.bankFee, price.profit + fee.money, pricing.version,
        input.requestKey, product.id, category.id, restock, secretBox, fee.fee, fee.coins]);
    await client.query("INSERT INTO ledger (user_id, amount, kind, order_id) VALUES ($1,$2,'order',$3)", [userId, -pay, rows[0].id]);
    await spendOnOrder(client, userId, rows[0].id, fee.coins);
    const order = (await client.query(`SELECT ${orderFields} FROM orders WHERE id=$1`, [rows[0].id])).rows[0];
    return { order, replay: false };
  });
}

/** Сколько заказ списал деньгами: цена − старая скидка танга + сбор, не оплаченный батарейкой. Ровно это и возвращается. */
export const paidMoney = (o: { price: number; coins: number; fee: number; fee_coins: number }) => o.price - o.coins + o.fee - o.fee_coins;

const next: Record<string, string[]> = { paid: ['processing', 'done', 'cancelled'], processing: ['done', 'cancelled'], done: [], cancelled: [] };

/** Смена статуса админом. Отмена = возврат денег на баланс (ровно один раз). */
export async function setOrderStatus(db: Db, orderId: number, adminId: string, status: 'processing' | 'done' | 'cancelled', reason = '', delivery = '') {
  return tx(db, async (client) => {
    const found = await client.query('SELECT user_id FROM orders WHERE id=$1', [orderId]);
    if (!found.rows[0]) throw new AppError(404, 'missing');
    await lockUser(client, found.rows[0].user_id, true);
    const order = (await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0];
    if (order.status === status) return { changed: false, status };
    if (status === 'cancelled') {
      // Fragment уже оплачен (или перевод в пути) — возврат денег покупателю = двойная потеря. Сначала разберитесь с переводом.
      const auto = (await client.query("SELECT status FROM fragment_jobs WHERE order_id=$1", [orderId])).rows[0];
      if (auto && ['paying', 'sent', 'confirmed', 'unknown'].includes(auto.status)) throw new AppError(409, 'autopaid', { auto: auto.status });
    }
    if (!next[order.status].includes(status)) return { changed: false, status: order.status as string };
    if (status === 'done' && order.category_id && !delivery.trim()) {
      const cat = (await client.query('SELECT delivery FROM categories WHERE id=$1', [order.category_id])).rows[0];
      if (cat?.delivery === 'code') throw new AppError(400, 'delivery_required');
    }
    await client.query('UPDATE orders SET status=$2, cancel_reason=$3, handled_by=$4, delivery=$5, updated_at=now() WHERE id=$1',
      [orderId, status, status === 'cancelled' ? reason.slice(0, 300) : order.cancel_reason, adminId || null, status === 'done' && delivery ? delivery.slice(0, 2000) : order.delivery]);
    // Заказ закрыт — данные входа больше не нужны: стираем пароль и код.
    if (status === 'done' || status === 'cancelled') await wipeLogin(client, orderId);
    // Штучный товар возвращается на склад, если заказ отменили.
    if (status === 'cancelled' && order.restock) await client.query('UPDATE products SET stock = stock + 1, sold = GREATEST(sold - 1, 0) WHERE id=$1 AND stock IS NOT NULL', [order.product_id]);
    let rewards: Awaited<ReturnType<typeof onOrderDone>> | undefined;
    if (status === 'cancelled') {
      // Возвращаем ровно то, что списали деньгами, и отдельно — списанные танга.
      await client.query("INSERT INTO ledger (user_id, amount, kind, order_id, created_by) VALUES ($1,$2,'refund',$3,$4)",
        [order.user_id, paidMoney(order), orderId, adminId || null]);
      await onOrderCancelled(client, { id: orderId, user_id: String(order.user_id), price: order.price, coins: order.coins, fee_coins: order.fee_coins });
    }
    if (status === 'done') rewards = await onOrderDone(client, { id: orderId, user_id: String(order.user_id), price: order.price, coins: order.coins, fee_coins: order.fee_coins });
    return { changed: true, status: status as string, rewards };
  });
}

export async function userOrders(db: Db, userId: string) {
  return (await db.query(`SELECT ${orderFields} FROM orders WHERE user_id=$1 ORDER BY id DESC LIMIT 100`, [userId])).rows;
}

/** Ручная корректировка баланса админом (бонус, компенсация, списание). Баланс не уходит в минус. */
export async function adjustBalance(db: Db, userId: string, adminId: string, amount: number, note: string, requestKey: string) {
  if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 100_000_000) throw new AppError(400, 'amount');
  if (!note.trim()) throw new AppError(400, 'note');
  return tx(db, async (client) => {
    await lockUser(client, userId, true);
    const same = await client.query('SELECT id FROM ledger WHERE request_key=$1', [requestKey]);
    if (same.rows[0]) return { replay: true, balance: await balance(client, userId) };
    if (amount < 0 && (await balance(client, userId)) + amount < 0) throw new AppError(402, 'balance');
    await client.query("INSERT INTO ledger (user_id, amount, kind, note, created_by, request_key) VALUES ($1,$2,'adjust',$3,$4,$5)",
      [userId, amount, note.trim().slice(0, 200), adminId, requestKey]);
    return { replay: false, balance: await balance(client, userId) };
  });
}

export async function history(db: Db, userId: string) {
  return (await db.query(
    `SELECT l.id, l.amount, l.kind, l.note, l.created_at, o.title, t.method_name FROM ledger l
     LEFT JOIN orders o ON o.id=l.order_id LEFT JOIN topups t ON t.id=l.topup_id
     WHERE l.user_id=$1 ORDER BY l.id DESC LIMIT 100`, [userId])).rows;
}

export async function userTopups(db: Db, userId: string) {
  return (await db.query(`SELECT ${topupFields} FROM topups WHERE user_id=$1 AND status<>'expired' ORDER BY created_at DESC LIMIT 50`, [userId])).rows;
}

export { topupFields, orderFields };

/* ---------- товары «через вход»: код и пароль ---------- */
async function wipeLogin(q: Db | Tx, orderId: number) {
  await q.query('UPDATE orders SET secret_box=NULL, code_box=NULL, secret_wiped_at=now() WHERE id=$1 AND (secret_box IS NOT NULL OR code_box IS NOT NULL OR secret_wiped_at IS NULL)', [orderId]);
}

/** Стереть данные входа у всех заказов старше 48 часов — даже если заказ забыли закрыть. */
export async function wipeOldLogins(db: Db) {
  const { rowCount } = await db.query("UPDATE orders SET secret_box=NULL, code_box=NULL, secret_wiped_at=now() WHERE (secret_box IS NOT NULL OR code_box IS NOT NULL) AND GREATEST(created_at, COALESCE(fix_submitted_at, created_at)) < now() - interval '48 hours'");
  return rowCount ?? 0;
}

async function loginOrder(q: Db | Tx, orderId: number) {
  const o = (await q.query(`SELECT o.*, c.input_type FROM orders o LEFT JOIN categories c ON c.id=o.category_id WHERE o.id=$1`, [orderId])).rows[0];
  if (!o) throw new AppError(404, 'missing');
  if (!loginTypes.includes(o.input_type)) throw new AppError(400, 'not_login');
  return o;
}

/** Оператор: «Запросить код» — покупателю придёт уведомление ввести код из Telegram/TikTok. */
export async function requestLoginCode(db: Db, orderId: number) {
  const o = await loginOrder(db, orderId);
  if (!['paid', 'processing'].includes(o.status) || o.secret_wiped_at) throw new AppError(409, 'state');
  await db.query('UPDATE orders SET code_requested_at=now(), code_submitted_at=NULL, code_box=NULL WHERE id=$1', [orderId]);
  return { userId: o.user_id as string };
}

/** Покупатель вводит код. Только свой заказ, только когда код запрошен. */
export async function submitLoginCode(db: Db, userId: string, orderId: number, raw: unknown) {
  const code = typeof raw === 'string' ? raw.replace(/[\s-]/g, '') : '';
  if (!/^[A-Za-z0-9]{4,12}$/.test(code)) throw new AppError(400, 'code');
  const { rowCount } = await db.query(
    `UPDATE orders SET code_box=$3, code_submitted_at=now()
     WHERE id=$1 AND user_id=$2 AND code_requested_at IS NOT NULL AND status IN ('paid','processing') AND secret_wiped_at IS NULL`,
    [orderId, userId, seal(code, 'order-code')]);
  if (!rowCount) throw new AppError(404, 'missing');
  return code;
}

/** Оператор открывает данные входа (каждое открытие пишется в журнал админа). */
export async function revealLogin(db: Db, orderId: number) {
  const o = await loginOrder(db, orderId);
  return {
    login: o.recipient as string,
    password: o.secret_box ? openBox(o.secret_box, 'order-secret').toString('utf8') : '',
    code: o.code_box ? openBox(o.code_box, 'order-code').toString('utf8') : '',
    wiped: !!o.secret_wiped_at && o.status !== 'paid' && o.status !== 'processing',
  };
}

/* ---------- исправление данных заказа ---------- */
/** Причины, которые оператор выбирает кнопкой (коды; текст — на языке покупателя в i18n и botText). Своя причина — любой текст до 200 символов. */
export const fixReasons = ['bad_login', 'bad_password', 'no_account', 'bad_id', 'bad_username', 'twofa'] as const;
/** Тип поля получателя у заказа: у товаров — из категории, у Stars/Premium/Steam — свой. */
async function orderInput(q: Db | Tx, orderId: number) {
  const o = (await q.query(`SELECT o.*, c.input_type FROM orders o LEFT JOIN categories c ON c.id=o.category_id WHERE o.id=$1`, [orderId])).rows[0];
  if (!o) throw new AppError(404, 'missing');
  const type = (o.kind === 'product' ? o.input_type : o.kind === 'steam' ? 'steam_login' : 'tg_username') as InputType;
  return { o, type };
}

/** Оператор: «данные неверные — пришлите заново». Пароль и код стираются сразу (они уже не нужны). */
/** Сколько ждать между нажатиями «Я в игре, готов», секунд. */
export const READY_COOLDOWN = 5 * 60;

/**
 * Покупатель в игре и готов принять товар (выдача в игре, CPM2). Только своё открытое заказ-с-выдачей-в-игре,
 * не чаще раза в 5 минут — чтобы не завалить оператора уведомлениями.
 */
export async function markOrderReady(db: Db, userId: string, orderId: number) {
  const { rows: [o] } = await db.query(
    `SELECT o.status, o.ready_at, c.ingame_handoff, (o.fix_requested_at IS NOT NULL AND o.fix_submitted_at IS NULL) AS fix_waiting,
            GREATEST(0, ${READY_COOLDOWN} - EXTRACT(EPOCH FROM now() - o.ready_at))::int AS wait
       FROM orders o LEFT JOIN categories c ON c.id = o.category_id WHERE o.id=$1 AND o.user_id=$2`, [orderId, userId]);
  if (!o) throw new AppError(404, 'missing');
  if (!o.ingame_handoff || !['paid', 'processing'].includes(o.status) || o.fix_waiting) throw new AppError(409, 'not_ready_state');
  if (o.ready_at && o.wait > 0) throw new AppError(429, 'ready_cooldown', { wait: o.wait });
  // Условие в UPDATE ещё раз проверяет паузу: два одновременных нажатия дадут одно уведомление.
  const { rows: [r] } = await db.query(
    `UPDATE orders SET ready_at = now(), ready_count = ready_count + 1
      WHERE id=$1 AND (ready_at IS NULL OR ready_at < now() - make_interval(secs => ${READY_COOLDOWN})) RETURNING ready_at`, [orderId]);
  if (!r) throw new AppError(429, 'ready_cooldown', { wait: READY_COOLDOWN });
  return r.ready_at as Date;
}

export async function requestOrderFix(db: Db, orderId: number, adminId: string, reason: unknown) {
  const text = typeof reason === 'string' ? reason.trim().slice(0, 200) : '';
  if (!text) throw new AppError(400, 'reason');
  const { o, type } = await orderInput(db, orderId);
  if (!['paid', 'processing'].includes(o.status)) throw new AppError(409, 'state');
  if (type === 'none') throw new AppError(400, 'no_input');
  if (o.fix_count >= 10) throw new AppError(409, 'fix_limit');
  await db.query(`UPDATE orders SET fix_requested_at=now(), fix_requested_by=$2, fix_reason=$3, fix_submitted_at=NULL,
    secret_box=NULL, code_box=NULL, code_requested_at=NULL, code_submitted_at=NULL, updated_at=now() WHERE id=$1`, [orderId, adminId, text]);
  return { userId: String(o.user_id) };
}

/** Покупатель присылает исправленные данные. Только свой заказ и только когда их попросили. */
export async function submitOrderFix(db: Db, userId: string, orderId: number, input: { recipient?: unknown; secret?: unknown }) {
  const { o, type } = await orderInput(db, orderId);
  if (String(o.user_id) !== userId || !o.fix_requested_at || o.fix_submitted_at || !['paid', 'processing'].includes(o.status)) throw new AppError(404, 'missing');
  const recipient = cleanInput(type, input.recipient);
  if (recipient === null || (type !== 'none' && !recipient)) throw new AppError(400, 'recipient');
  const secret = cleanSecret(type, input.secret);
  if (secret === null || (secret && secret === recipient)) throw new AppError(400, 'secret');
  const { rowCount } = await db.query(
    `UPDATE orders SET recipient=$3, secret_box=$4, secret_wiped_at=NULL, fix_submitted_at=now(), fix_count=fix_count+1, updated_at=now()
     WHERE id=$1 AND user_id=$2 AND fix_requested_at IS NOT NULL AND fix_submitted_at IS NULL AND status IN ('paid','processing')`,
    [orderId, userId, recipient, secret ? seal(secret, 'order-secret') : null]);
  if (!rowCount) throw new AppError(404, 'missing');
}

/** Покупатель не прислал данные за 24 часа — отмена с возвратом денег (и танга). */
export async function cancelStaleFixes(db: Db) {
  const { rows } = await db.query(`SELECT id, fix_requested_by FROM orders WHERE fix_requested_at < now() - interval '24 hours'
    AND fix_submitted_at IS NULL AND status IN ('paid','processing') LIMIT 50`);
  const done: number[] = [];
  for (const r of rows) {
    const result = await setOrderStatus(db, r.id, String(r.fix_requested_by ?? ''), 'cancelled', 'Нет данных от покупателя');
    if (result.changed) done.push(r.id);
  }
  return done;
}
