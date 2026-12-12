/**
 * Восстановление базы из бэкапа, который присылает бот (файл .dkb).
 *   DATABASE_URL=postgres://… SESSION_SECRET=… node scripts/restore-backup.ts dukoncha-2026-12-13_04-00.dkb
 * База должна быть ПУСТОЙ (новая): скрипт создаёт таблицы миграциями и загружает данные одной транзакцией.
 * SESSION_SECRET — тот же, что был на сервере, когда делался бэкап (без него файл не расшифровать).
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { migrate } from '../server/db.ts';
import { initSecretBox } from '../server/secretbox.ts';
import { readBackup, restoreBackup } from '../server/backup.ts';

const [file] = process.argv.slice(2);
const { DATABASE_URL, SESSION_SECRET } = process.env;
if (!file || !DATABASE_URL || !SESSION_SECRET) {
  console.error('Нужно: DATABASE_URL=… SESSION_SECRET=… node scripts/restore-backup.ts файл.dkb');
  process.exit(1);
}
initSecretBox(SESSION_SECRET);
const data = readBackup(readFileSync(file));
const db = new pg.Pool({ connectionString: DATABASE_URL });
const users = (await db.query("SELECT to_regclass('public.users') AS t")).rows[0].t
  ? (await db.query('SELECT COUNT(*)::int AS n FROM users')).rows[0].n : 0;
if (users > 0 && !process.argv.includes('--force')) {
  console.error(`В базе уже есть ${users} пользователей. Восстанавливайте в новую пустую базу (или добавьте --force, если точно понимаете, что всё текущее будет заменено).`);
  process.exit(1);
}
await migrate(db);
const r = await restoreBackup(db, data);
console.log(`✅ Восстановлено: таблиц ${r.tables}, строк ${r.rows}. Бэкап от ${data.createdAt}.`);
await db.end();
