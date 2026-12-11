import { readdirSync, readFileSync } from 'node:fs';
import { seedCatalog } from './seeds.mjs';
import { DatabaseSync } from 'node:sqlite';

const fixtures = [
  ['cars', 'Городской седан', 'Седани шаҳрӣ', 3900, 20, 'sedan'],
  ['cars', 'Гоночное купе', 'Купеи пойга', 5900, 20, 'coupe'],
  ['subscriptions', 'Музыка · 1 месяц', 'Мусиқӣ · 1 моҳ', 1900, 20, 'music'],
  ['subscriptions', 'Видео · 1 месяц', 'Видео · 1 моҳ', 2900, 20, 'video'],
  ['topups', '100 игровых монет', '100 тангаи бозӣ', 1500, 20, 'coins'],
  ['topups', '250 игровых монет', '250 тангаи бозӣ', 3200, 0, 'pack'],
];

export const images = new Set(fixtures.map((entry) => entry[5]));
export const categories = ['cars', 'subscriptions', 'topups'];
export const statuses = ['new', 'processing', 'closed', 'cancelled'];

export function transaction(db, action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = action();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function openDatabase(filename, demo) {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = OFF;');
  transaction(db, () => {
    db.exec('CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT');
    const folder = new URL('./migrations/', import.meta.url);
    for (const name of readdirSync(folder).filter((file) => file.endsWith('.sql')).sort()) {
      if (db.prepare('SELECT 1 FROM migrations WHERE name = ?').get(name)) continue;
      db.exec(readFileSync(new URL(name, folder), 'utf8'));
      db.prepare('INSERT INTO migrations VALUES (?)').run(name);
    }
    if (demo && !db.prepare('SELECT 1 FROM migrations WHERE name = ?').get('demo-fixtures')) {
      const insert = db.prepare(`
        INSERT INTO products (category, nameRu, nameTj, amount, stock, image, published)
        VALUES (?, ?, ?, ?, ?, ?, 1)
      `);
      for (const fixture of fixtures) insert.run(...fixture);
      db.prepare('INSERT INTO migrations VALUES (?)').run('demo-fixtures');
    }
    if (!db.prepare("SELECT 1 FROM migrations WHERE name='catalog-seeds'").get()) {
      seedCatalog(db);
      db.prepare("INSERT INTO migrations VALUES ('catalog-seeds')").run();
    }
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Invalid catalog references');
  });
  db.exec('PRAGMA foreign_keys = ON');
  return db;
}
