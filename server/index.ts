import { loadConfig } from './config.ts';
import { createPool, migrate } from './db.ts';
import { createApp } from './app.ts';
import { createBot } from './bot.ts';
import { logNotifier } from './notify.ts';
import { startRateTimer } from './rates.ts';
import { startJobs } from './jobs.ts';
import { createAutoDelivery, type AutoDelivery } from './autodeliver.ts';
import { createFragmentClient, createTonWallet, tonRubRate } from './fragment.ts';

const config = loadConfig();
const db = createPool(config.databaseUrl);
try { await migrate(db); }
catch (error) {
  console.error('База недоступна:', (error as Error).message,
    '\n→ проверьте DATABASE_URL: в Railway это ссылка ${{Postgres.DATABASE_URL}} на сервис базы в том же проекте');
  process.exit(1);
}

const bot = config.botToken ? createBot(db, config) : null;

// Автовыдача Fragment — только если в Railway → Variables заданы все три ключа и есть бот (кнопки и тревоги идут в бота).
let auto: AutoDelivery | null = null;
const { FRAGMENT_SEED, FRAGMENT_COOKIES, TONAPI_KEY, FRAGMENT_WALLET } = process.env;
if (bot && FRAGMENT_SEED && FRAGMENT_COOKIES && TONAPI_KEY) {
  try {
    const wallet = await createTonWallet(FRAGMENT_SEED, FRAGMENT_WALLET, TONAPI_KEY);
    auto = createAutoDelivery(db, { fragment: createFragmentClient(FRAGMENT_COOKIES, wallet), wallet, tonRubMicro: tonRubRate(TONAPI_KEY),
      hooks: bot.autoHooks(), confirmPollMs: 4_000 });
    bot.setAuto(auto);
    delete process.env.FRAGMENT_SEED;   // seed больше нигде не нужен — не держим его в окружении процесса
    console.log(`Автовыдача Fragment включена · кошелёк ${wallet.version} ${wallet.address}`);
  } catch (error) { console.error('Автовыдача Fragment не запустилась:', (error as Error).message); }
} else if (FRAGMENT_SEED || FRAGMENT_COOKIES || TONAPI_KEY) console.error('Автовыдача Fragment: нужны все три переменные FRAGMENT_SEED, FRAGMENT_COOKIES, TONAPI_KEY');
const app = createApp(db, config, bot?.notifier ?? logNotifier, {
  mount: (express) => bot?.mount(express),
  botUsername: () => bot?.username() ?? '',
  membership: bot?.membership,
  avatar: bot?.avatar,   // без бота (разработка) подписка не проверяется
  auto,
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

// Бот не должен ронять сайт: если Telegram недоступен или токен неверный — пишем понятную ошибку и пробуем снова.
async function startBot(attempt = 1): Promise<void> {
  if (!bot) return;
  try { await bot.start(); }
  catch (error) {
    const message = (error as Error).message ?? String(error);
    const hint = /401|Unauthorized/i.test(message) ? ' → BOT_TOKEN неверный или отозван: возьмите новый в @BotFather и обновите переменную'
      : /404|Not Found/i.test(message) ? ' → BOT_TOKEN неверный: проверьте, что скопирован целиком' : '';
    console.error(`bot: не запустился (попытка ${attempt}): ${message}${hint}`);
    setTimeout(() => void startBot(attempt + 1), Math.min(60_000, 5_000 * attempt)).unref();
  }
}
await startBot();
startRateTimer(db);
startJobs(db, bot?.alerts ?? null);   // черновики, напоминания админу, отчёт за день
// Автовыдача: досылка/проверка переводов, очередь «авто» — каждые 30 секунд.
if (auto) setInterval(() => { auto!.recover().catch((e) => console.error('[auto] recover', (e as Error).message)); }, 30_000).unref();

async function shutdown(signal: string, code = 0) {
  console.log(signal, '→ останавливаюсь');
  server.close();
  await bot?.stop().catch(() => {});
  await db.end().catch(() => {});
  process.exit(code);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
