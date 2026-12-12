import { loadConfig } from './config.ts';
import { createPool, migrate } from './db.ts';
import { createApp } from './app.ts';
import { createBot } from './bot.ts';
import { logNotifier } from './notify.ts';
import { startRateTimer } from './rates.ts';
import { startJobs } from './jobs.ts';

const config = loadConfig();
const db = createPool(config.databaseUrl);
await migrate(db);

const bot = config.botToken ? createBot(db, config) : null;
const app = createApp(db, config, bot?.notifier ?? logNotifier, {
  mount: (express) => bot?.mount(express),
  botUsername: () => bot?.username() ?? '',
  membership: bot?.membership,   // без бота (разработка) подписка не проверяется
});
const server = app.listen(config.port, config.host, () => {
  console.log(`Дӯконча API · http://${config.host}:${config.port} · ${config.production ? 'production' : 'development'}${bot ? '' : ' · без бота'}`);
});
// Медленные клиенты (атака Slowloris) не держат соединения вечно.
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 60;

// Неожиданная ошибка — в лог и аккуратный перезапуск менеджером процессов (systemd/pm2), а не работа в сломанном состоянии.
process.on('unhandledRejection', (error) => { console.error('unhandledRejection', error); });
process.on('uncaughtException', (error) => {
  console.error('uncaughtException', error);
  const alert = bot ? bot.notifier.serverError('uncaughtException: ' + error.message).catch(() => {}) : Promise.resolve();
  void alert.finally(() => shutdown('uncaughtException', 1));
});

if (bot) await bot.start();
startRateTimer(db);
startJobs(db, bot?.alerts ?? null);   // черновики, напоминания админу, отчёт за день

async function shutdown(signal: string, code = 0) {
  console.log(signal, '→ останавливаюсь');
  server.close();
  await bot?.stop().catch(() => {});
  await db.end().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
