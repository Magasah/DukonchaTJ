/**
 * Бэкап базы без внешних сервисов: каждую ночь вся база (кроме фото чеков и фото из чата) упаковывается в JSON,
 * сжимается и шифруется AES-256-GCM ключом из SESSION_SECRET, и бот присылает файл админам в Telegram.
 * Без SESSION_SECRET файл не открыть — даже если его кто-то перешлёт.
 * Восстановление: `node scripts/restore-backup.ts dukoncha-ГГГГ-ММ-ДД.dkb` (см. deploy/BACKUP.md).
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Db } from './db.ts';
import { open, seal } from './secretbox.ts';

const PURPOSE = 'backup:v1';
/**
 * Тяжёлые картинки-доказательства не кладём в бэкап (иначе он быстро перерастёт лимит Telegram 50 МБ).
 * Фото чека заменяется серой точкой 1×1 (у чека остаётся отпечаток sha256 — защита от повторного чека работает), фото из чата — пусто.
 */
const DOT = "'\\x52494646240000005745425056503820180000003001009d012a0100010001402625a400037000fef7f08000'::bytea";
const SKIP: Record<string, Record<string, string>> = {
  topups: { receipt: `CASE WHEN receipt IS NULL THEN NULL ELSE ${DOT} END` },
  support_messages: { photo: 'NULL' },
};

export type BackupFile = { version: 1; createdAt: string; migrations: string[]; tables: Record<string, Record<string, unknown>[]> };

async function tables(db: Db) {
  return (await db.query<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE' ORDER BY 1")).rows.map((r) => r.t);
}

export async function createBackup(db: Db): Promise<{ file: Buffer; rows: number; size: number; name: string }> {
  const out: BackupFile = { version: 1, createdAt: new Date().toISOString(), migrations: [], tables: {} };
  let rows = 0;
  for (const t of await tables(db)) {
    const cols = (await db.query<{ c: string }>(`SELECT column_name AS c FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`, [t])).rows.map((r) => r.c);
    const select = cols.map((c) => (SKIP[t]?.[c] ? `${SKIP[t][c]} AS "${c}"` : `"${c}"`)).join(', ');
    // bytea → base64, чтобы в JSON не раздувалось вдвое
    const list = (await db.query(`SELECT ${select} FROM "${t}"`)).rows.map((r) => {
      for (const [k, v] of Object.entries(r)) if (Buffer.isBuffer(v)) r[k] = { $b64: v.toString('base64') };
      return r;
    });
    out.tables[t] = list;
    rows += list.length;
  }
  out.migrations = (out.tables.schema_migrations ?? []).map((r) => String(r.name ?? r.id ?? ''));
  const file = seal(gzipSync(Buffer.from(JSON.stringify(out)), { level: 9 }), PURPOSE);
  const date = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 16).replace('T', '_').replace(':', '-');
  return { file, rows, size: file.length, name: `dukoncha-${date}.dkb` };
}

export function readBackup(file: Buffer): BackupFile {
  const data = JSON.parse(gunzipSync(open(file, PURPOSE)).toString('utf8')) as BackupFile;
  if (data.version !== 1) throw new Error('неизвестная версия бэкапа');
  return data;
}

/**
 * Восстановить в ЧИСТУЮ базу (после migrate). Всё в одной транзакции: либо целиком, либо ничего.
 * Триггеры (append-only, проверки баланса) и внешние ключи на время загрузки выключены — данные и так из целой базы.
 */
export async function restoreBackup(db: Db, data: BackupFile) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    const names = Object.keys(data.tables).filter((t) => t !== 'schema_migrations');
    await client.query(`TRUNCATE ${names.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY CASCADE`);
    let rows = 0;
    for (const t of names) {
      const list = data.tables[t].map((r) => {
        const row: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(r)) row[k] = v && typeof v === 'object' && '$b64' in (v as object) ? '\\x' + Buffer.from((v as { $b64: string }).$b64, 'base64').toString('hex') : v;
        return row;
      });
      for (let i = 0; i < list.length; i += 500) {
        await client.query(`INSERT INTO "${t}" SELECT * FROM json_populate_recordset(NULL::"${t}", $1::json)`, [JSON.stringify(list.slice(i, i + 500))]);
      }
      rows += list.length;
      // счётчики id — после последней записи
      const seqs = (await client.query(`SELECT a.attname AS col, pg_get_serial_sequence($1, a.attname) AS seq FROM pg_attribute a WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped`, [`"${t}"`])).rows.filter((r) => r.seq);
      for (const s of seqs) await client.query(`SELECT setval($1, GREATEST(COALESCE((SELECT MAX("${s.col}") FROM "${t}"), 0), 1), (SELECT MAX("${s.col}") FROM "${t}") IS NOT NULL)`, [s.seq]);
    }
    await client.query('COMMIT');
    return { tables: names.length, rows };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally { client.release(); }
}
