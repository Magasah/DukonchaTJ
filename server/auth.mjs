import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export function equalSecret(left, right) {
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(left), digest(right));
}

export function telegramIdentity(initData, token, now = Date.now()) {
  if (typeof initData !== 'string' || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  if (new Set(params.keys()).size !== params.size) return null;
  for (const [key, value] of params) {
    if (!/^[a-z][a-z0-9_]*$/.test(key) || /[\r\n]/.test(value)) return null;
  }
  const hash = params.get('hash') ?? '';
  if (!/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  params.sort();
  const data = Array.from(params, ([key, value]) => `${key}=${value}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = createHmac('sha256', key).update(data).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return null;

  const authDate = params.get('auth_date') ?? '';
  if (!/^\d{1,12}$/.test(authDate)) return null;
  const age = Math.floor(now / 1000) - Number(authDate);
  if (age < -30 || age > 3600) return null;
  try {
    const user = JSON.parse(params.get('user'));
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return null;
    const name = [user.first_name, user.last_name].filter(part => typeof part === 'string').join(' ');
    const avatar = /^https:\/\/(?:[a-z0-9-]+\.)*(?:telegram\.org|t\.me)\//i.test(user.photo_url) ? user.photo_url : '';
    return { id: String(user.id), authDate:Number(authDate), name, avatar, username: typeof user.username === 'string' ? user.username : '', start: params.get('start_param') };
  } catch {
    return null;
  }
}
