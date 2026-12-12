import pg from 'pg';
import { readdirSync, readFileSync } from 'node:fs';

// BIGINT и NUMERIC приходят строками; деньги у нас INTEGER, id пользователей — BIGINT как строка.
pg.types.setTypeParser(20, (value) => value);

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(url: string): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: Number(process.env.DB_POOL_MAX ?? 15),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,               // нет свободного соединения 5 с — ошибка сразу, а не вечное ожидание
    statement_timeout: 10_000,                    // ни один запрос не держит базу дольше 10 с
    idle_in_transaction_session_timeout: 15_000,  // зависшая транзакция не держит блокировки строк
    application_name: 'dukoncha',
  });
  pool.on('error', (error) => console.error('PostgreSQL pool error', error.message));
  return pool;
}

/** Транзакция. Конфликт сериализации/дедлок повторяем до 3 раз. */
export async function tx<T>(db: Db, work: (client: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      const code = (error as { code?: string }).code;
      if (attempt < 3 && (code === '40001' || code === '40P01')) continue;
      throw error;
    } finally {
      client.release();
    }
  }
}

export async function migrate(db: Db): Promise<void> {
  const folder = new URL('./migrations/', import.meta.url);
  await tx(db, async (client) => {
    // Один процесс мигрирует за раз.
    await client.query('SELECT pg_advisory_xact_lock(727001)');
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const done = new Set((await client.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((row) => row.name));
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await client.query(readFileSync(new URL(name, folder), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
      console.log('migration applied:', name);
    }
  });
}
