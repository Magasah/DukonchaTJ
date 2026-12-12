/**
 * Безопасность в одном месте:
 *  - картинки от пользователей: проверка по сигнатуре, только безопасные декодеры, перекодирование без метаданных;
 *  - отпечатки чека (точный sha256 и похожий dHash 1024 бита) против повторной отправки;
 *  - 2FA (TOTP, RFC 6238) для админов, секрет зашифрован AES-256-GCM;
 *  - лимиты запросов.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import sharp from 'sharp';
import { AppError } from './store.ts';

/* ---------------- картинки ---------------- */

// Декодируем только JPEG, PNG, WebP и HEIF/AVIF. GIF, TIFF, SVG, PDF, VIPS и прочие загрузчики libvips
// выключены целиком: в них находили уязвимости (CVE-2026-33327, -33328, -35590, -35591, librsvg).
sharp.block({ operation: ['VipsForeignLoad'] });
sharp.unblock({ operation: ['VipsForeignLoadJpegBuffer', 'VipsForeignLoadPngBuffer', 'VipsForeignLoadWebpBuffer', 'VipsForeignLoadHeifBuffer'] });
sharp.concurrency(1);            // меньше памяти на одну картинку
sharp.cache({ memory: 32, files: 0, items: 20 });

export type ImageKind = 'jpeg' | 'png' | 'webp' | 'avif' | 'heic' | 'gif' | 'pdf' | 'unknown';

/** Формат по первым байтам файла, а не по Content-Type и не по имени: их легко подделать. */
export function sniffImage(buf: Buffer): ImageKind {
  if (buf.length < 12) return 'unknown';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('latin1', 4, 8) === 'ftyp') {
    const brands = buf.toString('latin1', 8, Math.min(buf.length, 64));
    if (/avif|avis/.test(brands)) return 'avif';
    if (/heic|heix|hevc|hevx|heim|heis|mif1|msf1/.test(brands)) return 'heic';
  }
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  if (buf.toString('latin1', 0, 5) === '%PDF-') return 'pdf';
  return 'unknown';
}

export type CleanImage = { webp: Buffer; sha256: Buffer; phash: string; width: number; height: number };

/**
 * Файл от пользователя → чистый WebP. Любой «картинко-вирус» (полиглот, скрипт в EXIF, HTML внутри PNG)
 * не переживает декодирование в пиксели и новое кодирование: сохраняются только пиксели, метаданные (в т. ч. GPS) удаляются.
 */
export async function cleanImage(body: unknown, maxW: number, maxH: number, quality = 82): Promise<CleanImage> {
  if (!Buffer.isBuffer(body) || body.length < 100) throw new AppError(415, 'image');
  const kind = sniffImage(body);
  if (kind === 'heic') throw new AppError(415, 'heic');
  if (kind === 'pdf') throw new AppError(415, 'pdf');
  if (!['jpeg', 'png', 'webp', 'avif'].includes(kind)) throw new AppError(415, 'image');
  try {
    const input = sharp(body, { limitInputPixels: 40_000_000, failOn: 'error', sequentialRead: true, animated: false });
    const meta = await input.metadata();
    if (!meta.width || !meta.height || meta.width < 120 || meta.height < 120 || meta.width > 12_000 || meta.height > 12_000) throw new Error('size');
    const base = input.rotate();
    const [webp, raw] = await Promise.all([
      base.clone().resize({ width: maxW, height: maxH, fit: 'inside', withoutEnlargement: true }).webp({ quality }).toBuffer({ resolveWithObject: true }),
      base.clone().greyscale().resize(33, 32, { fit: 'fill' }).raw().toBuffer(),
    ]);
    return { webp: webp.data, sha256: createHash('sha256').update(body).digest(), phash: dHash(raw), width: webp.info.width, height: webp.info.height };
  } catch {
    throw new AppError(415, 'image');
  }
}

/**
 * dHash 1024 бита (32×32): пиксель заметно (на 3+ уровня) ярче соседа справа? Порог гасит шум JPEG на ровном фоне.
 * Порог и замеры — у SIMILAR_RECEIPT (store.ts).
 */
function dHash(gray: Buffer): string {
  let bits = '';
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) bits += gray[y * 33 + x] > gray[y * 33 + x + 1] + 2 ? '1' : '0';
  return bits;
}

/* ---------------- шифрование секретов ---------------- */

const keyFrom = (secret: string, purpose: string) => createHash('sha256').update(purpose + ':' + secret).digest();

export function encrypt(plain: Buffer, secret: string, purpose: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFrom(secret, purpose), iv);
  const data = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}
export function decrypt(box: Buffer, secret: string, purpose: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret, purpose), box.subarray(0, 12));
  decipher.setAuthTag(box.subarray(12, 28));
  return Buffer.concat([decipher.update(box.subarray(28)), decipher.final()]);
}

/* ---------------- TOTP (Google Authenticator, Authy, 1Password…) ---------------- */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function fromBase32(text: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of text.replace(/[\s=]/g, '').toUpperCase()) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export function totp(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[19] & 15;
  const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}
export const totpStep = (now = Date.now()) => Math.floor(now / 30_000);

/** Проверка кода: окно ±1 шаг (±30 с), код каждого шага принимается только один раз (lastStep). */
export function checkTotp(secret: Buffer, code: unknown, lastStep: number, now = Date.now()): number | null {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.trim())) return null;
  const current = totpStep(now);
  for (const step of [current - 1, current, current + 1]) {
    if (step <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(code.trim()))) return step;
  }
  return null;
}

export const totpUri = (secretB32: string, label: string) =>
  `otpauth://totp/${encodeURIComponent('Дӯконча:' + label)}?secret=${secretB32}&issuer=${encodeURIComponent('Dukoncha')}&algorithm=SHA1&digits=6&period=30`;

/** Подтверждение 2FA на 12 часов: привязано к админу и к его текущему секрету (сменил секрет — все подтверждения сгорают). */
export function signAdminProof(userId: string, secretBox: Buffer, key: string, ttlSec = 12 * 3600, now = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ u: userId, e: Math.floor(now / 1000) + ttlSec, k: fingerprint(secretBox) })).toString('base64url');
  return `${body}.${createHmac('sha256', key).update('adm2fa.' + body).digest('base64url')}`;
}
export function readAdminProof(token: unknown, userId: string, secretBox: Buffer, key: string, now = Date.now()): boolean {
  if (typeof token !== 'string' || token.length > 400) return false;
  const [body, sig] = token.split('.');
  if (!body || !sig) return false;
  const expected = createHmac('sha256', key).update('adm2fa.' + body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p.u === userId && p.k === fingerprint(secretBox) && Number.isSafeInteger(p.e) && p.e >= Math.floor(now / 1000);
  } catch { return false; }
}
const fingerprint = (box: Buffer) => createHash('sha256').update(box).digest('base64url').slice(0, 16);

/* ---------------- лимиты ---------------- */

/** Скользящее окно в памяти (один процесс). Ключ — пользователь, IP или «действие:пользователь». */
export function limiter(limit: number, windowMs: number, code = 'rate') {
  const hits = new Map<string, { n: number; until: number }>();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.until < now) hits.delete(k); }, Math.min(windowMs, 60_000)).unref();
  return {
    hit(key: string) {
      const now = Date.now();
      const entry = hits.get(key);
      if (!entry || entry.until < now) {
        // Атака с миллионов адресов (IPv6) не должна съесть память: при переполнении начинаем окно заново.
        if (hits.size >= 200_000) hits.clear();
        hits.set(key, { n: 1, until: now + windowMs });
        return;
      }
      if (++entry.n > limit) throw new AppError(429, code, { retryAfter: Math.ceil((entry.until - now) / 1000) });
    },
    reset(key: string) { hits.delete(key); },
  };
}
