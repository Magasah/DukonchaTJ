import { loadConfig } from './config.ts';
import { createPool, migrate } from './db.ts';

const db = createPool(loadConfig().databaseUrl);
await migrate(db);
await db.end();
console.log('migrations: ok');
