import { createHmac, timingSafeEqual } from 'node:crypto';

export type TelegramUser = { id: string; username: string; firstName: string; lastName: string; photoUrl: string; languageCode: string; isPremium: boolean };

/**
 * Проверка подписи Telegram initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
 * Живёт 1 час: утёкшую строку initData (лог, скриншот) нельзя использовать для входа дольше. Дальше работает токен сессии.
 */
export function verifyInitData(initData: unknown, botToken: string, maxAgeSec = 3600, now = Date.now()): TelegramUser | null {
  if (typeof initData !== 'string' || !initData || initData.length > 8192 || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') ?? '';
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  // Каждый ключ ровно один раз: иначе подпись проверяется по одному значению, а читается другое.
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) return null;
  params.delete('hash');
  const data = [...params].map(([key, value]) => `${key}=${value}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(data).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;
  const authDate = Number(params.get('auth_date'));
  const age = Math.floor(now / 1000) - authDate;
  if (!Number.isSafeInteger(authDate) || age < -60 || age > maxAgeSec) return null;
  try {
    const user = JSON.parse(params.get('user') ?? 'null');
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return null;
    const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';
    const photo = text(user.photo_url, 512);
    return {
      id: String(user.id), username: text(user.username, 32), firstName: text(user.first_name, 64), lastName: text(user.last_name, 64),
      photoUrl: /^https:\/\/([a-z0-9-]+\.)*(telegram\.org|t\.me)\//i.test(photo) ? photo : '', languageCode: text(user.language_code, 8), isPremium: user.is_premium === true,
    };
  } catch {
    return null;
  }
}

/**
 * Подписанный токен сессии: живёт 7 дней, переживает сворачивание Mini App.
 * v — версия сессий пользователя: админ поднял её (блокировка, «сбросить сессии») — старые токены больше не работают.
 */
export function signSession(userId: string, secret: string, version = 0, ttlSec = 7 * 86_400, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: userId, v: version, e: Math.floor(now / 1000) + ttlSec })).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

export function readSession(token: unknown, secret: string, now = Date.now()): { userId: string; version: number } | null {
  if (typeof token !== 'string' || token.length > 512) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { u, e, v = 0 } = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (typeof u !== 'string' || !/^\d{1,15}$/.test(u) || !Number.isSafeInteger(e) || e < Math.floor(now / 1000) || !Number.isSafeInteger(v)) return null;
    return { userId: u, version: v };
  } catch {
    return null;
  }
}

/** Для тестов: подписать initData так же, как это делает Telegram. */
export function signInitData(user: object, botToken: string, authDate = Math.floor(Date.now() / 1000)): string {
  const params = new URLSearchParams({ auth_date: String(authDate), query_id: 'test', user: JSON.stringify(user) });
  const data = [...params].map(([key, value]) => `${key}=${value}`).sort().join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  params.set('hash', createHmac('sha256', secret).update(data).digest('hex'));
  return params.toString();
}
