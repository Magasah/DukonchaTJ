import { createHash } from 'node:crypto';

export type Config = {
  production: boolean;
  port: number;
  databaseUrl: string;
  botToken: string;
  adminIds: Set<string>;
  publicUrl: string;
  sessionSecret: string;
  devUserId: string;
  /** 2FA для веб-админки: required — без кода админка закрыта (по умолчанию в production). */
  admin2fa: 'required' | 'optional';
  /** Множитель лимитов запросов. Только для нагрузочных тестов и фаззера; в production всегда 1. */
  rateLimitScale: number;
};

const fail = (message: string): never => { throw new Error(`Config: ${message}`); };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const botToken = (env.BOT_TOKEN ?? '').trim();
  const adminIds = new Set((env.ADMIN_IDS ?? '').split(',').map((id) => id.trim()).filter(Boolean));
  for (const id of adminIds) if (!/^[1-9]\d{4,14}$/.test(id)) fail(`ADMIN_IDS содержит неверный id "${id}"`);
  const publicUrl = (env.PUBLIC_URL ?? '').replace(/\/+$/, '');
  const databaseUrl = env.DATABASE_URL ?? '';
  if (!databaseUrl) fail('нужен DATABASE_URL');
  if (botToken && !/^\d+:[\w-]{30,}$/.test(botToken)) fail('BOT_TOKEN выглядит неверно');
  // Сервер «наружу» — это production или любой https-адрес. Тогда никаких послаблений для разработки,
  // даже если в .env по ошибке осталось NODE_ENV=development (частая ошибка при переносе .env на VPS).
  const exposed = production || publicUrl.startsWith('https://');
  if (exposed && (env.DEV_USER_ID ?? '').trim()) fail('DEV_USER_ID на сервере с https запрещён: через него можно войти без Telegram. Удалите строку из .env');
  if (exposed && env.ADMIN_2FA === 'optional') fail('на сервере с https 2FA админа обязательна: уберите ADMIN_2FA=optional');
  if (exposed && Number(env.RATE_LIMIT_SCALE ?? 1) !== 1) fail('на сервере с https RATE_LIMIT_SCALE менять нельзя');
  if (exposed) {
    if (!botToken) fail('в production нужен BOT_TOKEN');
    if (!adminIds.size) fail('в production нужен ADMIN_IDS');
    if (!publicUrl.startsWith('https://')) fail('в production нужен PUBLIC_URL с https://');
    if ((env.SESSION_SECRET ?? '').length < 32) fail('в production нужен SESSION_SECRET длиной 32+');
    if (/^(.)\1+$/.test(env.SESSION_SECRET ?? '') || /change|secret|example|12345/i.test(env.SESSION_SECRET ?? '')) fail('SESSION_SECRET слишком простой — сгенерируйте случайный');
  }
  const devUserId = exposed ? '' : (env.DEV_USER_ID ?? '').trim();
  if (devUserId && !/^[1-9]\d{0,14}$/.test(devUserId)) fail('DEV_USER_ID должен быть числом');
  // Без явного секрета (только разработка) выводим его из токена, чтобы сессии не сбрасывались на каждом старте.
  const sessionSecret = env.SESSION_SECRET || createHash('sha256').update('dukoncha-dev:' + botToken).digest('hex');
  const admin2fa = (env.ADMIN_2FA ?? (exposed ? 'required' : 'optional')) as Config['admin2fa'];
  if (!['required', 'optional'].includes(admin2fa)) fail('ADMIN_2FA: required или optional');
  if (production && admin2fa !== 'required') fail('в production 2FA админа обязательна (ADMIN_2FA=required)');
  const rateLimitScale = Number(env.RATE_LIMIT_SCALE ?? 1);
  if (!(rateLimitScale >= 1 && rateLimitScale <= 10_000)) fail('RATE_LIMIT_SCALE: от 1 до 10000');
  if (production && rateLimitScale !== 1) fail('в production RATE_LIMIT_SCALE менять нельзя');
  return { production, port: Number(env.PORT ?? 4173), databaseUrl, botToken, adminIds, publicUrl, sessionSecret, devUserId, admin2fa, rateLimitScale };
}
