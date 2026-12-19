import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import sharp, { type OverlayOptions } from 'sharp';
import { createApp } from '../server/app.ts';
import { signInitData } from '../server/auth.ts';
import { loadConfig } from '../server/config.ts';
import { createPool, migrate, type Db } from '../server/db.ts';
import type { Notifier } from '../server/notify.ts';
import { createMembership } from '../server/membership.ts';

export const BOT_TOKEN = '123456:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz';
export const ADMIN = '900000001';

/** members — кто «подписан» на канал (фейковый Telegram); null — проверка подписки выключена. */
export async function setup(env: Record<string, string> = {}, members: Set<string> | null = null) {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/dukoncha_test';
  const reset = createPool(url);
  await reset.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await reset.end();
  const db: Db = createPool(url);
  await migrate(db);
  // Старые тесты денег считают без сервисного сбора; сбор и батарейку проверяет отдельный тест (он включает сбор сам).
  await db.query(`INSERT INTO settings (key, value) VALUES ('coins', '{"feeFixed":0,"feeBps":0}') ON CONFLICT (key) DO UPDATE SET value = settings.value || '{"feeFixed":0,"feeBps":0}'`);
  await db.query("UPDATE payment_methods SET status='active', details='+992 900 00 00 01', recipient='Тест', app_link='https://pay.example.tj/?s={amount}' WHERE id IN ('alif','dc')");
  const events: string[] = [];
  const notifier: Notifier = {
    async topupSubmitted(id) { events.push('topup:' + id); },
    async topupReviewed(id) { events.push('reviewed:' + id); },
    async orderCreated(id) { events.push('order:' + id); },
    async orderUpdated(id) { events.push('updated:' + id); },
    async supportMessage(id) { events.push('support:' + id); },
    async supportPhoto(id) { events.push('support-photo:' + id); },
    async giveawayWon(userId) { events.push('won:' + userId); },
    async fixRequested(id) { events.push('fix-req:' + id); },
    async fixSubmitted(id) { events.push('fix-sent:' + id); },
    async supportReply(userId) { events.push('reply:' + userId); },
    async balanceAdjusted(userId, amount) { events.push(`adjust:${userId}:${amount}`); },
    async reviewCreated(id) { events.push('review:' + id); },
    async broadcastQueued(id) { events.push('broadcast:' + id); },
    async broadcastTest(adminId) { events.push('broadcast-test:' + adminId); },
    async serverError(text) { events.push('error:' + text); },
    async codeRequested(id) { events.push('code-requested:' + id); },
    async codeSubmitted(id, code) { events.push(`code:${id}:${code}`); },
    async orderReady(id) { events.push('ready:' + id); },
  };
  const config = loadConfig({ DATABASE_URL: url, BOT_TOKEN, ADMIN_IDS: ADMIN, SESSION_SECRET: 'x'.repeat(40), NODE_ENV: 'test', ...env });
  const lookups = { count: 0, fail: false };
  const membership = members ? createMembership(db, async (_channel, userId) => {
    lookups.count++;
    if (lookups.fail) throw new Error('Bad Request: member list is inaccessible');
    return { status: members.has(userId) ? 'member' : 'left' };
  }, () => {}) : undefined;
  const server = createApp(db, config, notifier, { membership }).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  async function login(id: string, username = 'user' + id, acceptTerms = true) {
    const res = await fetch(base + '/auth', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: signInitData({ id: Number(id), first_name: 'Test', username }, BOT_TOKEN) }) });
    const { token } = await res.json();
    if (acceptTerms) await fetch(base + '/me/terms', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ version: 1, adult: true }) });
    const call = async (path: string, method = 'GET', body?: unknown, type = 'application/json') => {
      const r = await fetch(base + path, { method, headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': type } : {}), ...call.headers },
        body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) });
      return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null, headers: r.headers };
    };
    call.headers = {} as Record<string, string>;   // доп. заголовки (например, x-admin-proof)
    call.token = token as string;
    return call;
  }
  // Каждый чек — разная картинка: одинаковый файл к двум заявкам сервер справедливо отклоняет как повторный.
  const receipts = await Promise.all(Array.from({ length: 30 }, () => uniqueReceipt()));
  let next = 0;
  return { db, base, events, login, lookups, get receipt() { return receipts[next++ % receipts.length]; }, uniqueReceipt, key: () => randomUUID(), async close() { server.close(); await db.end(); } };
}

/** Случайный «чек» как скриншот банка: зелёная шапка, сумма, строки текста. Каждый вызов — другой перевод. */
export async function uniqueReceipt(): Promise<Buffer> {
  const rnd = () => Math.random();
  const bar = (w: number, h: number, v: number) => sharp({ create: { width: w, height: h, channels: 3, background: { r: v, g: v, b: v } } }).png().toBuffer();
  const layers: OverlayOptions[] = [
    { input: await sharp({ create: { width: 540, height: 150, channels: 3, background: '#1aa260' } }).png().toBuffer(), top: 0, left: 0 },
    { input: await bar(Math.round(150 + rnd() * 150), 45, 20), top: 210, left: 120 },
  ];
  for (let i = 0; i < 14; i++) layers.push({ input: await bar(Math.round(100 + rnd() * 300), 17, 60), top: 310 + i * 40, left: 40 });
  return sharp({ create: { width: 540, height: 960, channels: 3, background: '#ffffff' } }).composite(layers).png().toBuffer();
}
