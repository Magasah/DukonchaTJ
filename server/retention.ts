/**
 * Хранение данных. Раз в час удаляем то, что больше не нужно, чтобы база не росла и Railway не брал деньги за место:
 *  • картинки чеков — через receiptDays после проверки (запись пополнения, сумма и отпечаток чека для поиска повторов остаются);
 *  • фото из чата поддержки — через photoDays (сообщение остаётся с пометкой «фото удалено»);
 *  • закрытые чаты целиком — через chatDays после закрытия.
 * Деньги (ledger, coin_ledger), заказы и пополнения не удаляются никогда.
 * Работаем пачками по 200 строк — без долгих блокировок, база не «замирает».
 */
import type { Db } from './db.ts';
import { AppError } from './store.ts';

export type Retention = { receiptDays: number; photoDays: number; chatDays: number };
export const defaultRetention: Retention = { receiptDays: 7, photoDays: 7, chatDays: 90 };
export const retentionLimits: Record<keyof Retention, [number, number]> = { receiptDays: [3, 365], photoDays: [3, 365], chatDays: [14, 3650] };
/** 1×1 WebP вместо удалённого чека: столбец чека для одобренных пополнений обязан быть не пустым. */
const DOT = Buffer.from('52494646240000005745425056503820180000003001009d012a0100010001402625a400037000fef7f08000', 'hex');
const BATCH = 200;

export async function getRetention(db: Db): Promise<Retention> {
  const row = (await db.query("SELECT value FROM settings WHERE key='retention'")).rows[0];
  return { ...defaultRetention, ...(row?.value ?? {}) };
}
export async function saveRetention(db: Db, body: Record<string, unknown>): Promise<Retention> {
  const next = { ...await getRetention(db) };
  for (const key of Object.keys(retentionLimits) as (keyof Retention)[]) {
    if (body[key] === undefined) continue;
    const v = body[key], [min, max] = retentionLimits[key];
    if (!Number.isInteger(v) || (v as number) < min || (v as number) > max) throw new AppError(400, 'retention', { field: key, min, max });
    next[key] = v as number;
  }
  await db.query(`INSERT INTO settings (key, value) VALUES ('retention', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value=$1::jsonb, updated_at=now()`, [JSON.stringify(next)]);
  return next;
}

/** Одна пачка очистки. Возвращает, сколько удалено; вызывайте, пока не вернёт нули (или раз в час — догонит). */
export async function purgeOld(db: Db) {
  const r = await getRetention(db);
  const receipts = (await db.query(
    `UPDATE topups SET receipt = $2, receipt_purged_at = now()
      WHERE id IN (SELECT id FROM topups WHERE receipt_purged_at IS NULL AND status IN ('approved', 'rejected')
                   AND receipt IS NOT NULL AND reviewed_at < now() - make_interval(days => $1) LIMIT ${BATCH})`, [r.receiptDays, DOT])).rowCount ?? 0;
  const photos = (await db.query(
    `UPDATE support_messages SET photo = NULL, photo_purged_at = now()
      WHERE id IN (SELECT id FROM support_messages WHERE photo IS NOT NULL AND created_at < now() - make_interval(days => $1) LIMIT ${BATCH})`, [r.photoDays])).rowCount ?? 0;
  const old = (await db.query(
    `SELECT id FROM support_tickets WHERE status = 'closed' AND coalesce(closed_at, updated_at) < now() - make_interval(days => $1) LIMIT ${BATCH}`, [r.chatDays])).rows.map((x) => x.id);
  let chats = 0;
  if (old.length) {
    await db.query('DELETE FROM support_messages WHERE ticket_id = ANY($1::int[])', [old]);
    chats = (await db.query('DELETE FROM support_tickets WHERE id = ANY($1::int[])', [old])).rowCount ?? 0;
  }
  return { receipts, photos, chats };
}

/** Сколько места занято: вся база и самые тяжёлые таблицы. */
export async function storageStats(db: Db) {
  const total = (await db.query('SELECT pg_database_size(current_database())::bigint AS bytes')).rows[0].bytes;
  const tables = (await db.query(
    `SELECT relname AS name, pg_total_relation_size(relid)::bigint AS bytes FROM pg_catalog.pg_statio_user_tables
      ORDER BY pg_total_relation_size(relid) DESC LIMIT 6`)).rows.map((x) => ({ name: x.name as string, bytes: Number(x.bytes) }));
  const waiting = (await db.query(
    `SELECT (SELECT count(*) FROM topups WHERE receipt_purged_at IS NULL AND receipt IS NOT NULL AND status IN ('approved','rejected'))::int AS receipts,
            (SELECT count(*) FROM support_messages WHERE photo IS NOT NULL)::int AS photos`)).rows[0];
  return { bytes: Number(total), tables, stored: waiting as { receipts: number; photos: number } };
}
