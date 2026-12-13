/**
 * Танга — бонусная монета Дӯконча. Работает как «батарейка» (как в Tonkeeper): оплачивает только сервисный сбор заказа.
 * Цена товара и наценка всегда оплачиваются деньгами — магазин не уходит в минус ни на одном заказе.
 *
 * Правила (как для денег, см. AGENTS.md):
 *  - только целые числа; баланс = сумма строк coin_ledger (таблица только на добавление, баланс не уходит в минус — триггер);
 *  - каждая операция с балансом — в транзакции после lockUser();
 *  - каждое начисление защищено уникальным индексом (user_id, kind, ref): один кешбэк на заказ, один вход в день и т.д.;
 *  - танга нельзя купить, вывести или перевести — только заработать и потратить здесь.
 *
 * Сбор = feeFixed + feeBps от цены (вверх). Батарейкой сбор оплачивается целиком: 1 танга = 1 дирам сбора.
 */
import { createHash, randomBytes } from 'node:crypto';
import type { Db, Tx } from './db.ts';
import { tx } from './db.ts';
import { AppError, lockUser } from './store.ts';
import type { Membership } from './membership.ts';

/* ---------- настройки ---------- */
export type CoinSettings = {
  enabled: boolean;
  cashbackBps: number;       // кешбэк от оплаченной деньгами суммы, bps (200 = 2%)
  feeFixed: number;          // сервисный сбор заказа, дирамы (100 = 1 TJS); 0 = без сбора
  feeBps: number;            // плюс доля от цены, bps (100 = 1%), округление вверх
  checkin: number[];         // награда за 1…7-й день серии входов
  referrerReward: number;    // пригласившему, когда друг сделал первый заказ
  inviteeReward: number;     // приглашённому за первый заказ
  referralMinOrder: number;  // минимальная сумма первого заказа друга, дирамы
  reviewReward: number;      // за отзыв о выполненном заказе
  expireDays: number;        // танга сгорают после стольких дней без начислений и трат
  leaderPrizes: number[];    // приз танга за 1–3 место в таблице приглашений месяца (выплата 1-го числа)
};
export const defaultCoins: CoinSettings = {
  enabled: true, cashbackBps: 200, feeFixed: 100, feeBps: 0, checkin: [2, 2, 3, 3, 4, 5, 30],
  referrerReward: 300, inviteeReward: 100, referralMinOrder: 1000, reviewReward: 20, expireDays: 180, leaderPrizes: [1000, 500, 250],
};
const int = (v: unknown, min: number, max: number) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;

export async function getCoinSettings(q: Db | Tx): Promise<CoinSettings> {
  const row = (await q.query("SELECT value FROM settings WHERE key='coins'")).rows[0];
  return { ...defaultCoins, ...(row?.value ?? {}) };
}
/** Допустимые значения (те же показывает форма в админке). */
export const coinLimits = {
  cashbackBps: [0, 2000], feeFixed: [0, 100_000], feeBps: [0, 1000], checkin: [0, 10_000], referrerReward: [0, 100_000], inviteeReward: [0, 100_000],
  referralMinOrder: [0, 10_000_000], reviewReward: [0, 10_000], expireDays: [1, 3650], leaderPrizes: [0, 1_000_000],
} as const;
export async function saveCoinSettings(db: Db, v: Record<string, unknown>): Promise<CoinSettings> {
  // Ошибка называет поле — админ сразу видит, что поправить.
  const bad = (field: string) => { throw new AppError(400, 'coin_settings', { field, limits: (coinLimits as Record<string, readonly number[]>)[field] ?? null }); };
  if (typeof v.enabled !== 'boolean') bad('enabled');
  for (const k of ['cashbackBps', 'feeFixed', 'feeBps', 'referrerReward', 'inviteeReward', 'referralMinOrder', 'reviewReward', 'expireDays'] as const) {
    if (!int(v[k], coinLimits[k][0], coinLimits[k][1])) bad(k);
  }
  if (!Array.isArray(v.checkin) || v.checkin.length !== 7 || !v.checkin.every((n) => int(n, ...coinLimits.checkin))) bad('checkin');
  if (v.leaderPrizes !== undefined && (!Array.isArray(v.leaderPrizes) || v.leaderPrizes.length !== 3 || !v.leaderPrizes.every((n) => int(n, ...coinLimits.leaderPrizes)))) bad('leaderPrizes');
  const value: CoinSettings = {
    enabled: v.enabled as boolean, cashbackBps: v.cashbackBps as number, feeFixed: v.feeFixed as number, feeBps: v.feeBps as number, checkin: v.checkin as number[],
    referrerReward: v.referrerReward as number, inviteeReward: v.inviteeReward as number, referralMinOrder: v.referralMinOrder as number,
    reviewReward: v.reviewReward as number, expireDays: v.expireDays as number,
    leaderPrizes: (v.leaderPrizes as number[] | undefined) ?? defaultCoins.leaderPrizes,
  };
  await db.query(`INSERT INTO settings (key, value) VALUES ('coins', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()`, [JSON.stringify(value)]);
  return value;
}

export async function coinBalance(q: Db | Tx, userId: string): Promise<number> {
  return (await q.query('SELECT COALESCE(SUM(amount),0)::int AS b FROM coin_ledger WHERE user_id=$1', [userId])).rows[0].b;
}
const today = `(now() AT TIME ZONE 'Asia/Dushanbe')::date`;

/* ---------- заказы: сервисный сбор и батарейка ---------- */
/** Сервисный сбор заказа с такой ценой. Считается всегда (даже если танга выключены — тогда платится деньгами). */
export function serviceFee(s: CoinSettings, price: number) {
  return s.feeFixed + Math.ceil(price * s.feeBps / 10_000);
}
/** Заряд батарейки: на сколько сборов хватит танга (по фиксированной части сбора). */
export function batteryCharges(s: CoinSettings, coins: number) {
  return s.enabled && s.feeFixed > 0 ? Math.floor(Math.max(0, coins) / s.feeFixed) : 0;
}

/**
 * Сколько танга списать за сбор в этом заказе (пользователь уже заблокирован). Только всё или ничего:
 * хватает на весь сбор — платим батарейкой, иначе 409 и человек видит, что сбор будет деньгами.
 */
export async function feeFromCoins(client: Tx, userId: string, wanted: unknown, fee: number): Promise<number> {
  if (wanted !== true || fee <= 0) return 0;
  const [s, have] = await Promise.all([getCoinSettings(client), coinBalance(client, userId)]);
  if (!s.enabled || have < fee) throw new AppError(409, 'coins', { need: fee, have });
  return fee;
}
export async function spendOnOrder(client: Tx, userId: string, orderId: number, coins: number) {
  if (coins > 0) await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'spend',$3)", [userId, -coins, String(orderId)]);
}

type OrderRow = { id: number; user_id: string; price: number; coins: number; fee_coins: number };
/** Заказ выполнен: кешбэк с оплаченной деньгами части; первый заказ приглашённого — награда обоим. Вызывается внутри setOrderStatus. */
export async function onOrderDone(client: Tx, order: OrderRow): Promise<{ referrer?: string; referrerReward?: number; inviteeReward?: number; cashback: number }> {
  const s = await getCoinSettings(client);
  if (!s.enabled) return { cashback: 0 };
  const paid = order.price - order.coins;
  const cashback = Math.floor(paid * s.cashbackBps / 10_000);
  if (cashback > 0) await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'cashback',$3) ON CONFLICT DO NOTHING", [order.user_id, cashback, String(order.id)]);
  const user = (await client.query('SELECT referred_by FROM users WHERE id=$1', [order.user_id])).rows[0];
  if (!user?.referred_by || paid < s.referralMinOrder) return { cashback };
  // Только первый выполненный заказ друга: других выполненных до этого не было.
  const earlier = await client.query("SELECT 1 FROM orders WHERE user_id=$1 AND status='done' AND id<>$2 LIMIT 1", [order.user_id, order.id]);
  if (earlier.rowCount) return { cashback };
  const referrer = String(user.referred_by);
  const r1 = s.referrerReward > 0 ? await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'referral',$3) ON CONFLICT DO NOTHING", [referrer, s.referrerReward, order.user_id]) : { rowCount: 0 };
  const r2 = s.inviteeReward > 0 ? await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'invite_bonus',$3) ON CONFLICT DO NOTHING", [order.user_id, s.inviteeReward, order.user_id]) : { rowCount: 0 };
  return { cashback, referrer: r1.rowCount ? referrer : undefined, referrerReward: r1.rowCount ? s.referrerReward : 0, inviteeReward: r2.rowCount ? s.inviteeReward : 0 };
}
/** Заказ отменён: списанные танга (сбор батарейкой или старая скидка) возвращаются ровно один раз. */
export async function onOrderCancelled(client: Tx, order: OrderRow) {
  const back = order.coins + order.fee_coins;
  if (back > 0) await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'refund',$3) ON CONFLICT DO NOTHING", [order.user_id, back, String(order.id)]);
}

/* ---------- ежедневный вход ---------- */
export async function checkin(db: Db, userId: string) {
  const s = await getCoinSettings(db);
  if (!s.enabled) throw new AppError(403, 'coins_off');
  return tx(db, async (client) => {
    await lockUser(client, userId);
    const u = (await client.query(`SELECT checkin_day::text AS day, checkin_streak, ${today}::text AS today, (${today} - 1)::text AS yesterday FROM users WHERE id=$1`, [userId])).rows[0];
    if (u.day === u.today) return { already: true, reward: 0, streak: u.checkin_streak as number };
    const streak = u.day === u.yesterday ? (u.checkin_streak as number) + 1 : 1;
    const reward = s.checkin[(streak - 1) % 7];
    if (reward > 0) await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'checkin',$3)", [userId, reward, u.today]);
    await client.query(`UPDATE users SET checkin_day=${today}, checkin_streak=$2 WHERE id=$1`, [userId, streak]);
    return { already: false, reward, streak };
  });
}

/* ---------- приглашения ---------- */
/**
 * Привязать пригласившего. Только для новых: аккаунт создан меньше суток назад, заказов ещё нет, пригласивший — не сам человек.
 * Код приходит подписанным от Telegram (start_param в initData или /start в боте), подделать чужой вход нельзя.
 */
export async function setReferrer(db: Db, userId: string, code: unknown) {
  const m = typeof code === 'string' ? /^ref_([1-9]\d{0,14})$/.exec(code) : null;
  if (!m || m[1] === userId) return false;
  const { rowCount } = await db.query(
    `UPDATE users SET referred_by=$2, referred_at=now() WHERE id=$1 AND referred_by IS NULL AND created_at > now() - interval '1 day'
       AND NOT EXISTS (SELECT 1 FROM orders WHERE user_id=$1) AND EXISTS (SELECT 1 FROM users WHERE id=$2 AND NOT blocked)`, [userId, m[1]]);
  return rowCount === 1;
}

/* ---------- задания ---------- */
export async function claimTask(db: Db, membership: Membership | undefined, userId: string, taskId: number) {
  const task = (await db.query('SELECT id, channel, reward FROM coin_tasks WHERE id=$1 AND active', [taskId])).rows[0];
  if (!task) throw new AppError(404, 'missing');
  if (!(await getCoinSettings(db)).enabled) throw new AppError(403, 'coins_off');
  // Подписку проверяет Telegram. Не удалось проверить (бот не админ канала) — награду не даём, чтобы не раздавать даром.
  const member = membership ? await membership.isMember(task.channel, userId) : false;
  if (member !== true) throw new AppError(409, 'not_member', { channel: task.channel });
  return tx(db, async (client) => {
    await lockUser(client, userId);
    const r = await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'task',$3) ON CONFLICT DO NOTHING", [userId, task.reward, String(task.id)]);
    return { reward: r.rowCount ? task.reward as number : 0 };
  });
}

/** Награда за отзыв (один раз на заказ, за любую оценку — не покупаем хорошие отзывы). */
export async function reviewReward(db: Db, userId: string, orderId: number) {
  const s = await getCoinSettings(db);
  if (!s.enabled || s.reviewReward <= 0) return 0;
  const r = await db.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'review',$3) ON CONFLICT DO NOTHING", [userId, s.reviewReward, String(orderId)]);
  return r.rowCount ? s.reviewReward : 0;
}

/* ---------- экран «Танга» ---------- */
export async function coinsOverview(db: Db, userId: string) {
  const [s, bal, u, tasks, history, invited, lastMove] = await Promise.all([
    getCoinSettings(db), coinBalance(db, userId),
    db.query(`SELECT checkin_day::text AS day, checkin_streak, ${today}::text AS today, (${today} - 1)::text AS yesterday FROM users WHERE id=$1`, [userId]),
    db.query(`SELECT t.id, t.channel, t.title, t.title_tj, t.title_en, t.reward, t.sponsor,
                EXISTS (SELECT 1 FROM coin_ledger l WHERE l.user_id=$1 AND l.kind='task' AND l.ref=t.id::text) AS done
              FROM coin_tasks t WHERE t.active ORDER BY t.position, t.id`, [userId]),
    db.query('SELECT id, amount, kind, ref, note, created_at FROM coin_ledger WHERE user_id=$1 ORDER BY id DESC LIMIT 50', [userId]),
    db.query(`SELECT COUNT(*)::int AS invited,
                (SELECT COALESCE(SUM(amount),0)::int FROM coin_ledger WHERE user_id=$1 AND kind='referral') AS earned,
                (SELECT COUNT(*)::int FROM coin_ledger WHERE user_id=$1 AND kind='referral') AS bought
              FROM users WHERE referred_by=$1`, [userId]),
    db.query("SELECT max(created_at) AS at FROM coin_ledger WHERE user_id=$1 AND kind<>'expire'", [userId]),
  ]);
  const row = u.rows[0];
  const alive = row.day === row.today || row.day === row.yesterday;
  const streak = alive ? row.checkin_streak as number : 0;
  const expiresAt = bal > 0 && lastMove.rows[0].at ? new Date(new Date(lastMove.rows[0].at).getTime() + s.expireDays * 86_400_000).toISOString() : null;
  return {
    balance: bal, enabled: s.enabled, expiresAt,
    charges: batteryCharges(s, bal),
    rules: { cashbackBps: s.cashbackBps, feeFixed: s.feeFixed, feeBps: s.feeBps, referrerReward: s.referrerReward, inviteeReward: s.inviteeReward, referralMinOrder: s.referralMinOrder, reviewReward: s.reviewReward, expireDays: s.expireDays },
    checkin: { done: row.day === row.today, streak, rewards: s.checkin },
    referral: { code: 'ref_' + userId, ...invited.rows[0] },
    tasks: tasks.rows, history: history.rows,
  };
}

/* ---------- админ ---------- */
export async function adjustCoins(db: Db, userId: string, adminId: string, amount: number, note: string, requestKey: string) {
  if (!Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > 10_000_000) throw new AppError(400, 'amount');
  if (!note.trim()) throw new AppError(400, 'note');
  return tx(db, async (client) => {
    await lockUser(client, userId, true);
    if (amount < 0 && (await coinBalance(client, userId)) + amount < 0) throw new AppError(402, 'coins');
    await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref, note, created_by) VALUES ($1,$2,'admin',$3,$4,$5) ON CONFLICT DO NOTHING",
      [userId, amount, requestKey, note.trim().slice(0, 200), adminId]);
    return { balance: await coinBalance(client, userId) };
  });
}

export async function saveTask(db: Db, id: number | null, b: Record<string, unknown>) {
  const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
  const channel = text(b.channel, 64).replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, '');
  if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(channel) || !text(b.title, 120) || !int(b.reward, 1, 100_000)) throw new AppError(400, 'task');
  const values = [channel, text(b.title, 120), text(b.title_tj, 120), text(b.title_en, 120), b.reward, text(b.sponsor, 80), b.active !== false, Number.isSafeInteger(b.position) ? b.position : 0];
  if (id) {
    const { rowCount } = await db.query('UPDATE coin_tasks SET channel=$2, title=$3, title_tj=$4, title_en=$5, reward=$6, sponsor=$7, active=$8, position=$9 WHERE id=$1', [id, ...values]);
    if (!rowCount) throw new AppError(404, 'missing');
    return id;
  }
  return (await db.query('INSERT INTO coin_tasks (channel, title, title_tj, title_en, reward, sponsor, active, position) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id', values)).rows[0].id as number;
}
export async function adminTasks(db: Db) {
  return (await db.query(`SELECT t.*, (SELECT COUNT(*)::int FROM coin_ledger l WHERE l.kind='task' AND l.ref=t.id::text) AS claimed FROM coin_tasks t ORDER BY t.position, t.id`)).rows;
}
export async function coinStats(db: Db) {
  return (await db.query(`SELECT
      COALESCE(SUM(amount) FILTER (WHERE amount > 0), 0)::bigint AS issued,
      COALESCE(-SUM(amount) FILTER (WHERE kind='spend'), 0)::bigint - COALESCE(SUM(amount) FILTER (WHERE kind='refund'), 0)::bigint AS spent,
      COALESCE(-SUM(amount) FILTER (WHERE kind='expire'), 0)::bigint AS expired,
      COALESCE(SUM(amount), 0)::bigint AS outstanding,
      COUNT(DISTINCT user_id) FILTER (WHERE kind='checkin' AND created_at > now() - interval '1 day')::int AS checkins_today,
      (SELECT COUNT(*)::int FROM users WHERE referred_by IS NOT NULL) AS referred
    FROM coin_ledger`)).rows[0];
}

/** Сгорание: нет начислений и трат дольше expireDays — остаток списывается (раз в день, задача в jobs.ts). */
export async function expireCoins(db: Db) {
  const s = await getCoinSettings(db);
  const { rows } = await db.query(
    `SELECT user_id FROM coin_ledger GROUP BY user_id
     HAVING SUM(amount) > 0 AND max(created_at) FILTER (WHERE kind <> 'expire') < now() - make_interval(days => $1) LIMIT 500`, [s.expireDays]);
  let n = 0;
  for (const { user_id } of rows) {
    await tx(db, async (client) => {
      await lockUser(client, String(user_id), true);
      const bal = await coinBalance(client, String(user_id));
      if (bal <= 0) return;
      const r = await client.query(`INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'expire',${today}::text) ON CONFLICT DO NOTHING`, [user_id, -bal]);
      n += r.rowCount ?? 0;
    });
  }
  return n;
}

/* ---------- розыгрыши ---------- */
type Entry = { user_id: string; tickets: number };
/**
 * Честный выбор победителей. Участники идут по порядку первого билета; на каждом шаге
 * число = sha256(seed + ':' + шаг) mod (оставшиеся билеты). Победитель выбывает, его билеты убираются.
 * Любой может повторить расчёт по опубликованному seed и списку участников и проверить sha256(seed) = seed_hash.
 */
export function pickWinners(seed: string, entries: Entry[], n: number): string[] {
  const pool = entries.filter((e) => e.tickets > 0).map((e) => ({ ...e }));
  const winners: string[] = [];
  for (let step = 0; winners.length < n && pool.length; step++) {
    const total = pool.reduce((sum, e) => sum + e.tickets, 0);
    const r = Number(BigInt('0x' + createHash('sha256').update(`${seed}:${step}`).digest('hex')) % BigInt(total));
    let acc = 0;
    const i = pool.findIndex((e) => (acc += e.tickets) > r);
    winners.push(pool[i].user_id);
    pool.splice(i, 1);
  }
  return winners;
}
const publicName = `trim(u.first_name || ' ' || CASE WHEN u.last_name <> '' THEN left(u.last_name, 1) || '.' ELSE '' END)`;
async function entries(q: Db | Tx, giveawayId: number) {
  return (await q.query(
    `SELECT t.user_id::text AS user_id, SUM(t.count)::int AS tickets, ${publicName} AS name FROM giveaway_tickets t JOIN users u ON u.id=t.user_id
     WHERE t.giveaway_id=$1 GROUP BY t.user_id, u.first_name, u.last_name ORDER BY MIN(t.id)`, [giveawayId])).rows as (Entry & { name: string })[];
}
const giveawayFields = `id, title, title_tj, title_en, prize, prize_tj, prize_en, image, sponsor, ends_at, winners_count, free_ticket, ticket_price, max_tickets, prize_coins,
  seed_hash, CASE WHEN status='drawn' THEN seed ELSE NULL END AS seed, status, winners, drawn_at, created_at,
  (SELECT COALESCE(SUM(count),0)::int FROM giveaway_tickets t WHERE t.giveaway_id=g.id) AS tickets,
  (SELECT COUNT(DISTINCT user_id)::int FROM giveaway_tickets t WHERE t.giveaway_id=g.id) AS participants`;

export async function listGiveaways(db: Db, userId: string) {
  return (await db.query(
    `SELECT ${giveawayFields}, (SELECT COALESCE(SUM(count),0)::int FROM giveaway_tickets t WHERE t.giveaway_id=g.id AND t.user_id=$1) AS mine
     FROM giveaways g WHERE status='active' OR (status='drawn' AND drawn_at > now() - interval '30 days') ORDER BY (status='active') DESC, ends_at`, [userId])).rows;
}
export async function getGiveaway(db: Db, id: number, userId: string) {
  const g = (await db.query(
    `SELECT ${giveawayFields}, (SELECT COALESCE(SUM(count),0)::int FROM giveaway_tickets t WHERE t.giveaway_id=g.id AND t.user_id=$2) AS mine,
       EXISTS (SELECT 1 FROM giveaway_tickets t WHERE t.giveaway_id=g.id AND t.user_id=$2 AND t.free) AS has_free
     FROM giveaways g WHERE id=$1 AND status<>'cancelled'`, [id, userId])).rows[0];
  if (!g) throw new AppError(404, 'missing');
  // Список участников (имя «Муҳаммад М.» и число билетов) — для проверки розыгрыша. Без id и username.
  const list = (await entries(db, id)).map((e) => ({ name: e.name, tickets: e.tickets, me: e.user_id === userId }));
  return { ...g, entries: list };
}

/** Участие: бесплатный билет (один) или дополнительные за танга (не больше max_tickets). Повтор с тем же ключом ничего не меняет. */
export async function joinGiveaway(db: Db, userId: string, id: number, count: unknown, requestKey: string) {
  const free = count === 0;
  if (!free && !int(count, 1, 1000)) throw new AppError(400, 'count');
  return tx(db, async (client) => {
    await lockUser(client, userId);
    const g = (await client.query("SELECT * FROM giveaways WHERE id=$1 FOR SHARE", [id])).rows[0];
    if (!g || g.status !== 'active') throw new AppError(404, 'missing');
    if (new Date(g.ends_at).getTime() <= Date.now()) throw new AppError(409, 'ended');
    const same = await client.query('SELECT 1 FROM giveaway_tickets WHERE giveaway_id=$1 AND user_id=$2 AND request_key=$3', [id, userId, requestKey]);
    if (same.rowCount) return { replay: true };
    if (free) {
      if (!g.free_ticket) throw new AppError(400, 'count');
      const r = await client.query('INSERT INTO giveaway_tickets (giveaway_id, user_id, count, free, request_key) VALUES ($1,$2,1,true,$3) ON CONFLICT DO NOTHING', [id, userId, requestKey]);
      if (!r.rowCount) throw new AppError(409, 'duplicate');
      return { replay: false };
    }
    if (g.ticket_price <= 0) throw new AppError(400, 'count');
    const bought = (await client.query('SELECT COALESCE(SUM(count),0)::int AS n FROM giveaway_tickets WHERE giveaway_id=$1 AND user_id=$2 AND NOT free', [id, userId])).rows[0].n;
    if (bought + (count as number) > g.max_tickets) throw new AppError(409, 'max_tickets', { left: g.max_tickets - bought });
    const cost = (count as number) * g.ticket_price;
    if ((await coinBalance(client, userId)) < cost) throw new AppError(402, 'coins', { cost });
    await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'ticket',$3)", [userId, -cost, `${id}:${requestKey}`]);
    await client.query('INSERT INTO giveaway_tickets (giveaway_id, user_id, count, free, request_key) VALUES ($1,$2,$3,false,$4)', [id, userId, count, requestKey]);
    return { replay: false };
  });
}

export async function createGiveaway(db: Db, adminId: string, b: Record<string, unknown>) {
  const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
  const ends = new Date(typeof b.ends_at === 'string' ? b.ends_at : '');
  if (!text(b.title, 120) || !text(b.prize, 200) || isNaN(ends.getTime()) || ends.getTime() < Date.now() + 60_000 || ends.getTime() > Date.now() + 366 * 86_400_000
    || !int(b.winners_count, 1, 100) || !int(b.ticket_price, 0, 1_000_000) || !int(b.max_tickets, 1, 1000) || !int(b.prize_coins ?? 0, 0, 10_000_000)) throw new AppError(400, 'giveaway');
  const image = text(b.image, 300);
  if (image && !/^\/[\w./-]+$/.test(image)) throw new AppError(400, 'giveaway');
  const seed = randomBytes(32).toString('hex');
  const seedHash = createHash('sha256').update(seed).digest('hex');
  return (await db.query(
    `INSERT INTO giveaways (title, title_tj, title_en, prize, prize_tj, prize_en, image, sponsor, ends_at, winners_count, free_ticket, ticket_price, max_tickets, prize_coins, seed, seed_hash, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
    [text(b.title, 120), text(b.title_tj, 120), text(b.title_en, 120), text(b.prize, 200), text(b.prize_tj, 200), text(b.prize_en, 200), image, text(b.sponsor, 80),
      ends.toISOString(), b.winners_count, b.free_ticket !== false, b.ticket_price, b.max_tickets, b.prize_coins ?? 0, seed, seedHash, adminId])).rows[0].id as number;
}

/** Розыгрыш после окончания: победители по seed, приз танга — сразу на баланс, seed публикуется. */
export async function drawGiveaway(db: Db, id: number) {
  return tx(db, async (client) => {
    const g = (await client.query('SELECT * FROM giveaways WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!g) throw new AppError(404, 'missing');
    if (g.status !== 'active') throw new AppError(409, 'not_active');
    if (new Date(g.ends_at).getTime() > Date.now()) throw new AppError(409, 'not_ended');
    const list = await entries(client, id);
    const ids = pickWinners(g.seed, list, g.winners_count);
    const winners = ids.map((uid) => ({ user_id: uid, name: list.find((e) => e.user_id === uid)!.name }));
    for (const uid of ids) {
      if (g.prize_coins > 0) await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES ($1,$2,'prize',$3) ON CONFLICT DO NOTHING", [uid, g.prize_coins, String(id)]);
    }
    await client.query("UPDATE giveaways SET status='drawn', winners=$2, drawn_at=now() WHERE id=$1", [id, JSON.stringify(winners)]);
    return { winners, prize: g.prize as string };
  });
}

/** Отмена: билеты за танга возвращаются. */
export async function cancelGiveaway(db: Db, id: number) {
  return tx(db, async (client) => {
    const g = (await client.query('SELECT status FROM giveaways WHERE id=$1 FOR UPDATE', [id])).rows[0];
    if (!g) throw new AppError(404, 'missing');
    if (g.status !== 'active') throw new AppError(409, 'not_active');
    const paid = (await client.query(`SELECT user_id, -amount AS amount, ref FROM coin_ledger WHERE kind='ticket' AND ref LIKE $1`, [`${id}:%`])).rows;
    for (const p of paid) await client.query("INSERT INTO coin_ledger (user_id, amount, kind, ref, note) VALUES ($1,$2,'admin',$3,'Возврат: розыгрыш отменён') ON CONFLICT DO NOTHING", [p.user_id, p.amount, 'giveaway-refund:' + p.ref]);
    await client.query("UPDATE giveaways SET status='cancelled' WHERE id=$1", [id]);
    return { refunded: paid.length };
  });
}
export async function adminGiveaways(db: Db) {
  return (await db.query(`SELECT ${giveawayFields} FROM giveaways g ORDER BY id DESC LIMIT 100`)).rows;
}

/* ---------- таблица лидеров ---------- */
/** Начало месяца по Душанбе (UTC+5) для даты; offset -1 — прошлый месяц. */
export function monthStart(offset = 0, now = Date.now()) {
  const d = new Date(now + 5 * 3600_000);
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));
  return { key: m.toISOString().slice(0, 7), from: new Date(m.getTime() - 5 * 3600_000).toISOString(), to: new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1) - 5 * 3600_000).toISOString() };
}
const EARN = "('cashback','checkin','referral','invite_bonus','task','review')";
async function board(db: Db | Tx, kind: 'referrals' | 'coins', from: string, to: string, userId?: string) {
  const score = kind === 'referrals' ? "COUNT(*) FILTER (WHERE l.kind='referral')" : `SUM(l.amount) FILTER (WHERE l.kind IN ${EARN})`;
  const { rows } = await db.query(
    `WITH s AS (
       SELECT l.user_id, ${score}::int AS score, MIN(l.created_at) AS first FROM coin_ledger l
       WHERE l.created_at >= $1 AND l.created_at < $2 GROUP BY l.user_id),
     r AS (SELECT user_id, score, RANK() OVER (ORDER BY score DESC, first ASC) AS place FROM s WHERE score > 0)
     SELECT r.place::int, r.score, r.user_id::text, ${publicName} AS name FROM r JOIN users u ON u.id=r.user_id
     WHERE r.place <= 10 OR r.user_id::text = $3 ORDER BY r.place`, [from, to, userId ?? '']);
  return rows as { place: number; score: number; user_id: string; name: string }[];
}
export async function leaderboard(db: Db, userId: string) {
  const m = monthStart();
  const s = await getCoinSettings(db);
  const shape = (list: Awaited<ReturnType<typeof board>>) => ({
    top: list.filter((x) => x.place <= 10).map((x) => ({ place: x.place, name: x.name, score: x.score, me: x.user_id === userId })),
    me: list.find((x) => x.user_id === userId) ? { place: list.find((x) => x.user_id === userId)!.place, score: list.find((x) => x.user_id === userId)!.score } : null,
  });
  const [refs, coins] = await Promise.all([board(db, 'referrals', m.from, m.to, userId), board(db, 'coins', m.from, m.to, userId)]);
  return { month: m.key, endsAt: m.to, prizes: s.enabled ? s.leaderPrizes : [0, 0, 0], referrals: shape(refs), coins: shape(coins) };
}
/** 1-го числа: призы танга за 1–3 место по приглашениям прошлого месяца. Повторный вызов ничего не начислит (уникальный ref). */
export async function payLeaderPrizes(db: Db) {
  const s = await getCoinSettings(db);
  if (!s.enabled) return [];
  const m = monthStart(-1);
  const top = (await board(db, 'referrals', m.from, m.to)).filter((x) => x.place <= 3);
  const paid: { user_id: string; place: number; coins: number; name: string }[] = [];
  for (const w of top) {
    const coins = s.leaderPrizes[w.place - 1] ?? 0;
    if (coins <= 0) continue;
    const r = await db.query("INSERT INTO coin_ledger (user_id, amount, kind, ref, note) VALUES ($1,$2,'prize',$3,$4) ON CONFLICT DO NOTHING",
      [w.user_id, coins, `lb:${m.key}:${w.place}`, `Таблица лидеров ${m.key}: ${w.place} место`]);
    if (r.rowCount) paid.push({ user_id: w.user_id, place: w.place, coins, name: w.name });
  }
  return paid;
}
