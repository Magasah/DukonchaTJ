/** Защита от перегрузки и от опасных настроек сервера. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { loadConfig } from '../server/config.ts';
import { loadShedder, lruCache, semaphore } from '../server/guard.ts';
import { createApp } from '../server/app.ts';
import { createPool } from '../server/db.ts';
import { logNotifier } from '../server/notify.ts';

const base = { DATABASE_URL: 'postgres://x@127.0.0.1/x', BOT_TOKEN: '123456:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz', ADMIN_IDS: '900000001', SESSION_SECRET: 'a7f3c9e1b5d8f2a4c6e0b9d3f7a1c5e8' };

test('конфиг: на https нельзя DEV_USER_ID, выключить 2FA, ослабить лимиты; простой секрет запрещён', () => {
  const https = { ...base, PUBLIC_URL: 'https://shop.example.com', NODE_ENV: 'development' };
  assert.throws(() => loadConfig({ ...https, DEV_USER_ID: '900000001' }), /DEV_USER_ID/);
  assert.throws(() => loadConfig({ ...https, ADMIN_2FA: 'optional' }), /2FA/);
  assert.throws(() => loadConfig({ ...https, RATE_LIMIT_SCALE: '100' }), /RATE_LIMIT_SCALE/);
  assert.equal(loadConfig(https).admin2fa, 'required', 'NODE_ENV=development на https всё равно строгий режим');
  assert.throws(() => loadConfig({ ...https, SESSION_SECRET: 'x'.repeat(40) }), /простой/);
  assert.throws(() => loadConfig({ ...https, SESSION_SECRET: 'change-me-change-me-change-me-123' }), /простой/);
  assert.equal(loadConfig({ ...base, DEV_USER_ID: '1001' }).devUserId, '1001', 'локальная разработка — можно');
});

test('dev-вход: только напрямую с localhost, через прокси (как у Caddy) — нет', async () => {
  const db = createPool('postgres://postgres@127.0.0.1:5432/dukoncha_test');
  const config = loadConfig({ ...base, DATABASE_URL: 'postgres://postgres@127.0.0.1:5432/dukoncha_test', DEV_USER_ID: '1001', ADMIN_IDS: '' as string });
  const server = createApp(db, config, logNotifier).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth`;
  const post = (headers: Record<string, string> = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}' });
  try {
    assert.equal((await post()).status, 200, 'напрямую — вход для разработки');
    assert.equal((await post({ 'x-forwarded-for': '203.0.113.5' })).status, 401, 'через прокси — нельзя');
    assert.equal((await post({ 'x-real-ip': '203.0.113.5' })).status, 401);
    const port = (server.address() as AddressInfo).port;
    const status = await new Promise<number>((resolve, reject) => {
      const r = request({ host: '127.0.0.1', port, path: '/api/auth', method: 'POST', headers: { host: 'shop.example.com', 'content-type': 'application/json' } }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      r.on('error', reject); r.end('{}');
    });
    assert.equal(status, 401, 'чужой Host — нельзя');
  } finally { server.close(); await db.end(); }
});

test('сброс нагрузки: при переполнении — 503 «занято» с Retry-After, остальные запросы живут', async () => {
  const shed = loadShedder(3, 10_000);
  const app = express();
  app.use(shed.middleware);
  app.get('/', (_q, r) => { setTimeout(() => r.json({ ok: true }), 150); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    const res = await Promise.all(Array.from({ length: 10 }, () => fetch(url)));
    const codes = res.map((r) => r.status).sort();
    assert.equal(codes.filter((c) => c === 200).length, 3);
    assert.equal(codes.filter((c) => c === 503).length, 7);
    assert.equal(res.find((r) => r.status === 503)!.headers.get('retry-after'), '2');
    assert.equal((await fetch(url)).status, 200, 'после пика снова принимает');
    assert.equal(shed.stats().inFlight, 0);
  } finally { server.close(); }
});

test('сброс нагрузки: одна пауза сервера при паре запросов — не повод отказывать', async () => {
  const shed = loadShedder(300, 50);   // порог задержки 50 мс
  const app = express();
  app.use(shed.middleware);
  app.get('/', (_q, r) => r.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  try {
    const block = (ms: number) => { const end = Date.now() + ms; while (Date.now() < end) { /* «замерли», как при сборке мусора */ } };
    block(400);
    await new Promise((r) => setTimeout(r, 1100));   // замер задержки записан
    block(400);
    await new Promise((r) => setTimeout(r, 1100));   // и две секунды подряд «медленно»
    const codes = (await Promise.all(Array.from({ length: 3 }, () => fetch(url)))).map((r) => r.status);
    assert.deepEqual(codes, [200, 200, 200], 'запросов мало — пропускаем, даже если сервер подтормаживал');
  } finally { server.close(); }
});

test('очередь тяжёлой работы и кэш', async () => {
  const run = semaphore(2, 2);
  let active = 0, peak = 0;
  const job = () => run(async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 30)); active--; return 1; });
  const results = await Promise.allSettled(Array.from({ length: 6 }, job));
  assert.equal(peak, 2, 'одновременно не больше 2');
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 4, '2 работают + 2 в очереди');
  assert.equal(results.filter((r) => r.status === 'rejected').length, 2, 'остальным «занято»');

  const cache = lruCache<string>(2, 100, (v) => v.length);
  cache.set('a', 'xx', 1000); cache.set('b', 'yy', 1000); cache.get('a'); cache.set('c', 'zz', 1000);
  assert.equal(cache.get('b'), undefined, 'вытеснен самый старый');
  assert.equal(cache.get('a'), 'xx');
  cache.set('big', 'x'.repeat(60), 1000);
  assert.equal(cache.get('big'), undefined, 'слишком большое не кэшируется');
});

test('Railway: слушаем снаружи контейнера, доверяем одному прокси, домен берём из Railway, строгий режим', () => {
  const env = { DATABASE_URL: 'postgres://x@db/x', BOT_TOKEN: '123456:TEST_TOKEN_abcdefghijklmnopqrstuvwxyz', ADMIN_IDS: '900000001',
    SESSION_SECRET: 'a7f3c9e1b5d8f2a4c6e0b9d3f7a1c5e8', RAILWAY_ENVIRONMENT: 'production', RAILWAY_PUBLIC_DOMAIN: 'dukoncha.up.railway.app', PORT: '8080' };
  const c = loadConfig(env);
  assert.equal(c.host, '::');
  assert.equal(c.trustProxy, false);
  assert.equal(c.clientIpHeader, 'x-real-ip', 'IP — из X-Real-IP, который Railway перезаписывает');
  assert.equal(c.production, true, 'https на Railway = production, даже без NODE_ENV');
  assert.equal(c.publicUrl, 'https://dukoncha.up.railway.app');
  assert.equal(c.port, 8080);
  assert.equal(c.admin2fa, 'required', 'https-адрес Railway — строгий режим');
  assert.throws(() => loadConfig({ ...env, DEV_USER_ID: '1' }), /DEV_USER_ID/);
  assert.throws(() => loadConfig({ ...env, TRUST_PROXY: 'true' }), /TRUST_PROXY/);
});

test('Railway: лимит входа по X-Real-IP — один атакующий блокируется, остальные покупатели нет', async () => {
  const db = createPool('postgres://postgres@127.0.0.1:5432/dukoncha_test');
  const config = { ...loadConfig({ ...base, DATABASE_URL: 'postgres://postgres@127.0.0.1:5432/dukoncha_test' }), clientIpHeader: 'x-real-ip', trustProxy: false as const };
  const server = createApp(db, config, logNotifier).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth`;
  const auth = (ip: string) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': ip }, body: '{"initData":"bad"}' }).then((r) => r.status);
  try {
    const attacker = await Promise.all(Array.from({ length: 130 }, () => auth('203.0.113.66')));
    assert.ok(attacker.includes(429), 'атакующий упёрся в лимит');
    assert.equal(await auth('198.51.100.7'), 401, 'другой покупатель не заблокирован (401 = обычная проверка подписи)');
  } finally { server.close(); await db.end(); }
});
