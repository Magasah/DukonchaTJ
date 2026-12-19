/**
 * Фоновые задачи (раз в минуту):
 *  - брошенные черновики пополнения: через 45 мин — одно напоминание покупателю, через 12 часов — закрываются;
 *  - напоминания админу: чек ждёт 15 мин и 1 час, заказ не выполнен 30 мин и 3 часа;
 *  - отчёт за день в 23:00 по Душанбе;
 *  - данные входа (пароли, коды) у заказов старше 48 часов стираются.
 * Каждая задача обёрнута отдельно: сбой одной не останавливает остальные.
 */
import { expireCoins, monthStart, payLeaderPrizes } from './coins.ts';
import { createBackup } from './backup.ts';
import type { Db } from './db.ts';
import { tjs } from './money.ts';
import { cancelStaleFixes, wipeOldLogins } from './store.ts';
import { purgeOld } from './retention.ts';

export type AdminAlerts = {
  nudgeTopup(userId: string, amount: number, method: string): Promise<void>;   // покупателю: заявка без чека
  remindTopup(topupId: string, minutes: number): Promise<void>;
  remindOrder(orderId: number, minutes: number): Promise<void>;
  dailyReport(text: string): Promise<void>;
  backup(file: Buffer, name: string, caption: string): Promise<void>;
  ordersCancelled(ids: number[]): Promise<void>;
  leaderPrizes(winners: { user_id: string; place: number; coins: number; name: string }[], month: string): Promise<void>;
};

const DUSHANBE_OFFSET_MIN = 5 * 60;   // UTC+5, без перехода на летнее время
export const dushanbeDate = (now = Date.now()) => new Date(now + DUSHANBE_OFFSET_MIN * 60_000).toISOString().slice(0, 10);
export const dushanbeHour = (now = Date.now()) => new Date(now + DUSHANBE_OFFSET_MIN * 60_000).getUTCHours();

export async function expireDrafts(db: Db) {
  const { rowCount } = await db.query("UPDATE topups SET status='expired' WHERE status='draft' AND created_at < now() - interval '12 hours'");
  return rowCount ?? 0;
}

/**
 * Брошенное пополнение: заявку создали 45+ минут назад, чек не загружен — одно мягкое напоминание покупателю.
 * Только днём по Душанбе (9:00–22:00), не тем, кто заблокировал бота, и не позже, чем заявка сама закроется (12 ч).
 * Отметка ставится до отправки: даже при сбое или двух серверах человек получит не больше одного сообщения.
 */
export async function nudgeDrafts(db: Db, alerts: AdminAlerts, hour = dushanbeHour()) {
  if (hour < 9 || hour >= 22) return 0;
  const { rows } = await db.query(
    `UPDATE topups t SET nudged_at = now()
      WHERE t.id IN (SELECT d.id FROM topups d JOIN users u ON u.id = d.user_id
                      WHERE d.status = 'draft' AND d.nudged_at IS NULL AND NOT u.bot_blocked
                        AND d.created_at < now() - interval '45 minutes' AND d.created_at > now() - interval '11 hours'
                      ORDER BY d.created_at LIMIT 50)
      RETURNING t.user_id, t.pay_amount, t.method_name`);
  for (const r of rows) await alerts.nudgeTopup(r.user_id, r.pay_amount, r.method_name).catch(() => {});
  return rows.length;
}

/** Зависшие чеки и заказы → напоминание (не больше двух на каждый). Возвращает, сколько напомнили. */
export async function remind(db: Db, alerts: AdminAlerts) {
  let n = 0;
  const topups = await db.query(
    `UPDATE topups SET reminders = reminders + 1
     WHERE status='pending' AND ((reminders=0 AND submitted_at < now() - interval '15 minutes') OR (reminders=1 AND submitted_at < now() - interval '60 minutes'))
     RETURNING id, reminders`);
  for (const t of topups.rows) { await alerts.remindTopup(t.id, t.reminders === 1 ? 15 : 60).catch(() => {}); n++; }
  const orders = await db.query(
    `UPDATE orders SET reminders = reminders + 1
     WHERE status IN ('paid','processing') AND ((reminders=0 AND created_at < now() - interval '30 minutes') OR (reminders=1 AND created_at < now() - interval '3 hours'))
     RETURNING id, reminders`);
  for (const o of orders.rows) { await alerts.remindOrder(o.id, o.reminders === 1 ? 30 : 180).catch(() => {}); n++; }
  return n;
}

/** Текст отчёта за сутки по Душанбе. */
export async function dailyReportText(db: Db, date = dushanbeDate()) {
  const from = `${date}T00:00:00+05:00`;
  const { rows: [r] } = await db.query(
    `SELECT
       (SELECT COALESCE(SUM(price - coins + fee - fee_coins),0)::int  FROM orders WHERE status <> 'cancelled' AND created_at >= $1) AS revenue,
       (SELECT COALESCE(SUM(profit),0)::int FROM orders WHERE status <> 'cancelled' AND created_at >= $1) AS profit,
       (SELECT COUNT(*)::int FROM orders WHERE created_at >= $1) AS orders,
       (SELECT COUNT(*)::int FROM orders WHERE status = 'cancelled' AND created_at >= $1) AS cancelled,
       (SELECT COALESCE(SUM(amount),0)::int FROM topups WHERE status='approved' AND reviewed_at >= $1) AS topups,
       (SELECT COUNT(*)::int FROM users WHERE created_at >= $1) AS users,
       (SELECT COUNT(*)::int FROM users) AS users_total,
       (SELECT COUNT(*)::int FROM topups WHERE status='pending') AS pending,
       (SELECT COUNT(*)::int FROM orders WHERE status IN ('paid','processing')) AS open,
       (SELECT COALESCE(round(AVG(rating)::numeric, 1), 0)::text FROM reviews WHERE created_at >= $1) AS rating,
       (SELECT COUNT(*)::int FROM reviews WHERE created_at >= $1) AS reviews`, [from]);
  return [
    `📊 <b>Итоги дня · ${date.split('-').reverse().join('.')}</b>`, '',
    `💰 Выручка: <b>${tjs(r.revenue)}</b> · прибыль <b>${tjs(r.profit)}</b>`,
    `🛍 Заказов: <b>${r.orders}</b>${r.cancelled ? ` (отменено ${r.cancelled})` : ''}`,
    `💳 Пополнено: <b>${tjs(r.topups)}</b>`,
    `👤 Новых покупателей: <b>${r.users}</b> · всего ${r.users_total}`,
    r.reviews ? `⭐️ Отзывов: ${r.reviews}, средняя ${r.rating}` : '',
    r.pending || r.open ? `\n⏳ Ждут вас: чеков <b>${r.pending}</b>, заказов <b>${r.open}</b>` : '\n✅ Очередь пуста',
  ].filter(Boolean).join('\n');
}

export function startJobs(db: Db, alerts: AdminAlerts | null, log: (m: string) => void = console.log) {
  const run = async (name: string, work: () => Promise<unknown>) => { try { await work(); } catch (e) { log(`job ${name}: ${(e as Error).message}`); } };
  const tick = async () => {
    await run('drafts', () => expireDrafts(db));
    await run('stale-fixes', async () => {   // покупатель не прислал данные за 24 ч — отмена с возвратом
      const ids = await cancelStaleFixes(db);
      if (ids.length && alerts) await alerts.ordersCancelled(ids);
      return ids.length;
    });
    await run('wipe-logins', () => wipeOldLogins(db));   // данные входа живут не дольше 48 часов
    if (new Date().getMinutes() === 7) await run('coins-expire', () => expireCoins(db));
    // Раз в час: старые чеки, фото из чата и закрытые чаты — по срокам из админки («Хранение данных»).
    if (new Date().getMinutes() === 17) await run('retention', async () => { for (let i = 0; i < 10; i++) { const r = await purgeOld(db); if (!r.receipts && !r.photos && !r.chats) break; } });   // раз в час: сгорание танга после долгой неактивности
    if (!alerts) return;
    await run('remind', () => remind(db, alerts));
    await run('nudge-drafts', () => nudgeDrafts(db, alerts));
    await run('daily', async () => {
      if (dushanbeHour() < 23) return;
      const today = dushanbeDate();
      // Отправляем один раз в день, даже если серверов или перезапусков несколько.
      const { rowCount } = await db.query(
        `INSERT INTO settings (key, value) VALUES ('daily_report', $1::jsonb)
         ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=now() WHERE settings.value <> $1::jsonb`, [JSON.stringify(today)]);
      if (rowCount) await alerts.dailyReport(await dailyReportText(db, today));
    });
  };
  // Ночной бэкап в 04:00 по Душанбе: один раз в сутки, даже при перезапусках.
  const nightly = async () => {
    if (!alerts || dushanbeHour() !== 4) return;
    const today = dushanbeDate();
    const { rowCount } = await db.query(
      `INSERT INTO settings (key, value) VALUES ('backup_last', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=now() WHERE settings.value <> $1::jsonb`, [JSON.stringify(today)]);
    if (rowCount) await sendBackup(db, alerts);
  };
  // 1-го числа в 10:00 по Душанбе — призы таблицы лидеров за прошлый месяц.
  const monthly = async () => {
    if (!alerts || new Date(Date.now() + 5 * 3600_000).getUTCDate() !== 1 || dushanbeHour() < 10) return;
    const winners = await payLeaderPrizes(db);
    if (winners.length) await alerts.leaderPrizes(winners, monthStart(-1).key);
  };
  const tick2 = async () => { await tick(); await run('backup', nightly); await run('leaders', monthly); };
  const timer = setInterval(() => void tick2(), 60_000);
  timer.unref();
  setTimeout(() => void tick2(), 10_000).unref();
  return () => clearInterval(timer);
}

/** Сделать бэкап и отправить админам. Telegram принимает файлы ботов до 50 МБ. */
export async function sendBackup(db: Db, alerts: AdminAlerts) {
  const b = await createBackup(db);
  const mb = (b.size / 1048576).toFixed(2);
  if (b.size > 49 * 1048576) throw new Error(`бэкап ${mb} МБ больше лимита Telegram — нужен другой способ хранения`);
  await alerts.backup(b.file, b.name, `🗄 <b>Бэкап базы</b> · ${mb} МБ · строк: ${b.rows}\nЗашифрован ключом SESSION_SECRET. Сохраните файл; восстановление — deploy/BACKUP.md.`);
  return b;
}
