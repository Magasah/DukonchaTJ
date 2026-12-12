/**
 * Шифрование данных входа покупателей (пароли, коды) — AES-256-GCM, ключ выводится из SESSION_SECRET.
 * Без SESSION_SECRET расшифровать дамп базы невозможно. Без импортов из store — чтобы не было циклов.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

let master = '';
export function initSecretBox(secret: string) { master = secret; }
const key = (purpose: string) => { if (!master) throw new Error('secretbox: ключ не задан'); return createHash('sha256').update(purpose + ':' + master).digest(); };

export function seal(plain: string | Buffer, purpose: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(purpose), iv);
  const data = Buffer.concat([cipher.update(typeof plain === 'string' ? Buffer.from(plain, 'utf8') : plain), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}
export function open(box: Buffer, purpose: string): Buffer {
  const decipher = createDecipheriv('aes-256-gcm', key(purpose), box.subarray(0, 12));
  decipher.setAuthTag(box.subarray(12, 28));
  return Buffer.concat([decipher.update(box.subarray(28)), decipher.final()]);
}
