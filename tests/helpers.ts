import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import sharp from 'sharp';
import { createApp } from '../server/app.ts';
import { signInitData } from '../server/auth.ts';
import { loadConfig } from '../server/config.ts';
import { createPool, migrate, type Db } from '../server/db.ts';
import type { Notifier } from '../server/notify.ts';

export const BOT_TOKEN = '123456:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz';
export const ADMIN = '900000001';

export async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/dukoncha_test';
  const reset = createPool(url);
  await reset.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await reset.end();
  const db: Db = createPool(url);
  await migrate(db);
  await db.query("UPDATE payment_methods SET status='active', details='+992 900 00 00 01', recipient='Тест', app_link='https://pay.example.tj/?s={amount}' WHERE id IN ('alif','dc')");
  const events: string[] = [];
  const notifier: Notifier = {
    async topupSubmitted(id) { events.push('topup:' + id); },
    async topupReviewed(id) { events.push('reviewed:' + id); },
    async orderCreated(id) { events.push('order:' + id); },
    async orderUpdated(id) { events.push('updated:' + id); },
    async supportMessage(id) { events.push('support:' + id); },
    async supportReply(userId) { events.push('reply:' + userId); },
    async balanceAdjusted(userId, amount) { events.push(`adjust:${userId}:${amount}`); },
    async reviewCreated(id) { events.push('review:' + id); },
  };
  const config = loadConfig({ DATABASE_URL: url, BOT_TOKEN, ADMIN_IDS: ADMIN, SESSION_SECRET: 'x'.repeat(40), NODE_ENV: 'test' });
  const server = createApp(db, config, notifier).listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;

  async function login(id: string, username = 'user' + id, acceptTerms = true) {
    const res = await fetch(base + '/auth', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ initData: signInitData({ id: Number(id), first_name: 'Test', username }, BOT_TOKEN) }) });
    const { token } = await res.json();
    if (acceptTerms) await fetch(base + '/me/terms', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: JSON.stringify({ version: 1, adult: true }) });
    const call = async (path: string, method = 'GET', body?: unknown, type = 'application/json') => {
      const r = await fetch(base + path, { method, headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': type } : {}) },
        body: body === undefined ? undefined : Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) });
      return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : null };
    };
    return call;
  }
  const receipt = await sharp({ create: { width: 400, height: 700, channels: 3, background: '#ffffff' } }).png().toBuffer();
  return { db, base, events, login, receipt, key: () => randomUUID(), async close() { server.close(); await db.end(); } };
}
