import { loadConfig } from './config.ts';
import { createPool, migrate } from './db.ts';
import { createApp } from './app.ts';
import { createBot } from './bot.ts';
import { logNotifier } from './notify.ts';
import { startRateTimer } from './rates.ts';

const config = loadConfig();
const db = createPool(config.databaseUrl);
await migrate(db);

const bot = config.botToken ? createBot(db, config) : null;
const app = createApp(db, config, bot?.notifier ?? logNotifier, (app) => bot?.mount(app), () => bot?.username() ?? '');
const server = app.listen(config.port, '127.0.0.1', () => {
  console.log(`Дӯконча API · http://127.0.0.1:${config.port} · ${config.production ? 'production' : 'development'}${bot ? '' : ' · без бота'}`);
});
if (bot) await bot.start();
startRateTimer(db);

async function shutdown(signal: string) {
  console.log(signal, '→ останавливаюсь');
  server.close();
  await bot?.stop().catch(() => {});
  await db.end();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
