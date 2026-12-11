import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { get } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../server/app.mjs';
import { refundDemo, settleClosedDemo } from '../server/rewards.mjs';
import { startReply } from '../server/bot.mjs';
import { openDatabase } from '../server/database.mjs';

const ownerKey = 'test-only-owner-key-32-characters';
const testToken = '123456:test-only-not-a-token';
const testOwnerId = '8123456789';

async function start(db, options = {}) {
  const server = createApp(db, { serveUI: false, ...options }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())) };
}

function client(url, { cookie: initialCookie = '', initData } = {}) {
  let cookie = initialCookie;
  return {
    get cookie() { return cookie; },
    async request(path, { method = 'GET', body, headers = {} } = {}) {
      if (cookie) headers.Cookie = cookie;
      if (initData !== undefined) headers['X-Telegram-Init-Data'] = initData;
      if (body) headers['Content-Type'] = 'application/json';
      const response = await fetch(url + '/api' + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return { status: response.status, body: await response.json() };
    },
  };
}

function sign(id, authDate = Math.floor(Date.now() / 1000), start) {
  const fields = {
    ...(start ? {start_param:start} : {}),
    auth_date: String(authDate), query_id: 'test', signature: 'example-signature',
    user: JSON.stringify({ id, first_name: 'Demo' }),
  };
  const data = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => key + '=' + value).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(testToken).digest();
  return new URLSearchParams({ ...fields, hash: createHmac('sha256', key).update(data).digest('hex') }).toString();
}

test('demo catalog, replay, buyer isolation, stock, price and status survive restart', async (t) => {
  const directory = mkdtempSync('dukoncha-api-');
  const path = join(directory, 'test.sqlite');
  let db = openDatabase(path, true);
  let server = await start(db, { ownerKey });
  t.after(async () => {
    await server.close();
    db.close();
    for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
    rmdirSync(directory);
  });

  const buyer = client(server.url);
  const otherBuyer = client(server.url);
  const owner = client(server.url);
  await Promise.all([buyer.request('/session'), otherBuyer.request('/session'), owner.request('/session')]);
  const login = await owner.request('/demo-owner', { method: 'POST', body: { key: ownerKey } });
  assert.equal(login.body.owner, true);
  assert.equal((await buyer.request('/owner')).status, 403);
  assert.equal((await buyer.request('/demo-owner', { method: 'POST', body: { key: 'wrong' } })).status, 403);
  const catalog = (await buyer.request('/products')).body;
  assert.deepEqual(catalog.map(({ category }) => category), ['cars', 'cars', 'subscriptions', 'subscriptions', 'topups', 'topups']);
  assert.ok(catalog.every(({ demo }) => demo === 1));
  const [product, otherProduct] = catalog;
  const order = { productId: product.id, amount: product.amount, requestKey: randomUUID() };
  const postOrder = (body) => buyer.request('/orders', { method: 'POST', body });
  const invalidPrice = await postOrder({ ...order, amount: 1 });
  assert.deepEqual(invalidPrice, { status: 409, body: { error: 'price' } });
  const unavailable = catalog.find(({ stock }) => stock === 0);
  assert.equal((await postOrder({ productId: unavailable.id, amount: unavailable.amount, requestKey: randomUUID() })).body.error, 'unavailable');
  const double = await Promise.all([postOrder(order), postOrder(order)]);
  assert.deepEqual(double.map(({ status }) => status).sort(), [200, 201]);
  assert.deepEqual(double[0].body, double[1].body);
  const { id } = double[0].body;
  assert.equal((await buyer.request('/orders')).body.length, 1);
  assert.equal((await otherBuyer.request(`/orders/${id}`)).status, 404);
  assert.deepEqual((await otherBuyer.request('/orders')).body, []);
  assert.equal((await postOrder({ ...order, productId: otherProduct.id })).body.error, 'duplicate');
  const current = (await buyer.request('/products')).body.find((item) => item.id === product.id);
  assert.equal(current.stock, product.stock - 1);
  const update = (body) => owner.request(`/owner/products/${product.id}`, { method: 'PATCH', body });
  assert.equal((await update({ ...product, published: true })).body.error, 'stale');
  assert.equal((await update({ ...current, amount: 4100, published: true })).status, 200);
  assert.equal((await buyer.request(`/orders/${id}`)).body.amount, product.amount);

  const setStatus = (actor, status) => actor.request(`/owner/orders/${id}`, { method: 'PATCH', body: { status } });
  assert.equal((await setStatus(buyer, 'processing')).status, 403);
  assert.equal((await setStatus(owner, 'processing')).body.status, 'processing');
  await server.close();
  db.close();
  db = openDatabase(path, true);
  server = await start(db, { ownerKey });
  const resumed = client(server.url, { cookie: buyer.cookie });
  assert.equal((await resumed.request(`/orders/${id}`)).body.status, 'processing');
  assert.equal((await resumed.request('/products')).body.length, 6);
  const resumedOwner = client(server.url, { cookie: owner.cookie });
  assert.equal((await setStatus(resumedOwner, 'cancelled')).body.status, 'cancelled');
  assert.equal((await setStatus(resumedOwner, 'cancelled')).body.status, 'cancelled');
  assert.equal((await setStatus(resumedOwner, 'processing')).body.error, 'transition');
  assert.equal((await resumed.request('/products')).body[0].stock, product.stock);
});

test('owner can add, publish, hide and change demo products, while real products stay drafts', async (t) => {
  const db = openDatabase(':memory:', true);
  const server = await start(db, { ownerKey });
  t.after(async () => { await server.close(); db.close(); });
  const owner = client(server.url);
  await owner.request('/session');
  await owner.request('/demo-owner', { method: 'POST', body: { key: ownerKey } });
  const fixture = { category: 'topups', nameRu: 'Тест', nameTj: 'Санҷиш', image: 'coins', amount: 2500, stock: 2 };
  const add = (demo) => owner.request('/owner/products', { method: 'POST', body: { ...fixture, demo } });
  const { body: draft } = await add(false);
  const { body: product } = await add(true);
  const set = (item, published) => owner.request(`/owner/products/${item.id}`, {
    method: 'PATCH', body: { ...item, published, amount: 2100, stock: 1 },
  });
  assert.equal((await set(draft, true)).body.error, 'draftOnly');
  const published = (await set(product, true)).body;
  assert.equal(published.amount, 2100);
  assert.equal(published.stock, 1);
  assert.equal((await owner.request('/products')).body.length, 7);
  assert.equal((await set(published, false)).body.published, 0);
  assert.equal((await owner.request('/products')).body.length, 6);
  assert.equal((await owner.request('/demo-owner', { method: 'POST', body: { signOut: true } })).body.owner, false);
  assert.equal((await owner.request('/owner')).status, 403);
});

test('Telegram mode requires valid, recent signed initData and exact owner ID', async (t) => {
  const db = openDatabase(':memory:', false);
  const server = await start(db, { token: testToken, ownerId: testOwnerId, ownerKey, production: true });
  t.after(async () => { await server.close(); db.close(); });
  const now = Math.floor(Date.now() / 1000);
  const ownerData = sign(Number(testOwnerId));
  const customer = client(server.url, { initData: sign(7001) });
  const owner = client(server.url, { initData: ownerData });
  const browser = client(server.url, { cookie: 'dukoncha_demo=' + 'f'.repeat(64) });
  assert.equal((await browser.request('/session')).status, 401);
  assert.equal((await browser.request('/owner')).status, 401);
  assert.equal((await browser.request('/demo-owner', { method: 'POST', body: { key: ownerKey } })).status, 401);
  assert.equal((await customer.request('/owner')).status, 403);
  for (const [method, path] of [
    ['POST', '/owner/products'], ['PATCH', '/owner/products/1'], ['PATCH', '/owner/orders/1'],
  ]) {
    assert.equal((await customer.request(path, { method, body: {} })).status, 403);
  }
  const sameLowBits = client(server.url, { initData: sign(Number(testOwnerId) - 2 ** 32) });
  assert.equal((await sameLowBits.request('/owner')).status, 403);
  assert.equal((await customer.request('/session')).body.demoOwnerEnabled, false);
  assert.equal((await owner.request('/session')).body.owner, true);
  assert.deepEqual((await owner.request('/products')).body, []);
  const invalid = [
    sign(7001, now - 3601), sign(7001, now + 120), ownerData.replace(testOwnerId, '8123456788'),
    ownerData + '&auth_date=' + now, sign(testOwnerId),
  ];
  for (const initData of invalid) {
    assert.equal((await client(server.url, { initData }).request('/session')).status, 401);
  }
  assert.equal((await owner.request('/demo-owner', { method: 'POST', body: { key: ownerKey } })).status, 404);
});

test('production refuses to boot without Telegram configuration even with a demo owner key', () => {
  assert.throws(() => createApp(null, { production: true, ownerKey }), /required in production/);
  assert.throws(() => createApp(null, { production: true, token: testToken, ownerId: '9007199254740992' }), /valid TELEGRAM_OWNER_ID/);
});

test('demo rejects Telegram credentials, non-local hosts and foreign mutation origins', async (t) => {
  const db = openDatabase(':memory:', true);
  const server = await start(db);
  t.after(async () => { await server.close(); db.close(); });
  assert.equal((await client(server.url, { initData: sign(7001) }).request('/session')).status, 401);
  const hostStatus = await new Promise((resolve, reject) => {
    get(server.url + '/api/session', { headers: { Host: 'another.test' } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
  assert.equal(hostStatus, 403);
  assert.equal((await client(server.url).request('/session', { headers: { 'X-Forwarded-For': '127.0.0.1' } })).status, 403);
  const browser = client(server.url);
  await browser.request('/session');
  assert.equal((await browser.request('/orders', { method: 'POST', body: {}, headers: { Origin: 'https://another.test' } })).status, 403);
});

test('first referral only, closing is idempotent, cumulative refunds and cancellation preserve the ledger', async t => {
  const db = openDatabase(':memory:',true);
  const server = await start(db,{ownerKey});
  t.after(async () => { await server.close(); db.close(); });
  const inviter = client(server.url);
  const owner = client(server.url);
  const friend = client(server.url);
  const summary = async actor => (await actor.request('/rewards')).body;
  await inviter.request('/session');
  await owner.request('/session');
  await owner.request('/demo-owner',{method:'POST',body:{key:ownerKey}});
  const path = '/session'+(await summary(inviter)).link.slice(1);
  await inviter.request(path);
  assert.equal((await summary(inviter)).invited,0);
  await friend.request(path);
  await friend.request(path);
  await friend.request('/session'+(await summary(owner)).link.slice(1));
  assert.equal((await summary(inviter)).invited,1);
  assert.equal((await summary(owner)).invited,0);
  await friend.request('/profile',{method:'PATCH',body:{notifications:false,buyer:'ignored'}});
  assert.equal((await inviter.request('/session')).body.notifications,true);
  assert.equal((await friend.request('/session')).body.notifications,false);
  const product = (await owner.request('/products')).body[0];
  await owner.request('/owner/products/'+product.id,{method:'PATCH',body:{...product,amount:20000,published:true}});
  const order = async () => (await friend.request('/orders',{method:'POST',body:{
    productId:product.id,amount:20000,requestKey:randomUUID(),
  }})).body;
  const status = async (id,status) => owner.request('/owner/orders/'+id,{method:'PATCH',body:{status}});
  const first = await order();
  assert.equal((await summary(inviter)).pending,10);
  await status(first.id,'closed');
  settleClosedDemo(db,first.id);
  await status(first.id,'closed');
  assert.equal((await summary(inviter)).confirmed,10);
  assert.equal(refundDemo(db,first.id,5000),true);
  assert.equal(refundDemo(db,first.id,5000),false);
  assert.equal((await summary(inviter)).confirmed,7);
  await status(first.id,'cancelled');
  const second = await order();
  await status(second.id,'closed');
  const result = await summary(inviter);
  assert.deepEqual(result.history.map(e=>e.delta),[6,-7,-3,10]);
  assert.equal(result.confirmed,6);
  assert.equal(result.reversed,10);
  assert.equal(result.buyers,1);
  assert.equal((await summary(friend)).confirmed,0);
  await friend.request('/logout',{method:'POST',body:{}});
  assert.equal((await friend.request('/orders')).status,401);
});

test('Telegram referral uses only the signed start parameter and the configured main app', async t => {
  const db = openDatabase(':memory:',false);
  const server = await start(db,{ownerId:testOwnerId,token:testToken,production:true,mainApp:true});
  t.after(async () => { await server.close(); db.close(); });
  const parent = client(server.url,{initData:sign(301)});
  await parent.request('/session');
  const link = (await parent.request('/rewards')).body.link;
  assert.match(link,/^https:\/\/t\.me\/DukonchaTJBot\?startapp=ref_[a-zA-Z0-9_-]{24}$/);
  const startParam = new URL(link).searchParams.get('startapp');
  await client(server.url,{initData:sign(302)}).request('/session?startapp='+startParam);
  assert.equal((await parent.request('/rewards')).body.invited,0);
  await client(server.url,{initData:sign(303,undefined,startParam)}).request('/session');
  assert.equal((await parent.request('/rewards')).body.invited,1);
});

test('sections and brands gate visibility, card fields and delivery confirmation are mandatory', async t => {
  const db = openDatabase(':memory:',true);
  const server = await start(db,{ownerKey});
  t.after(async () => { await server.close(); db.close(); });
  const admin = client(server.url);
  await admin.request('/session');
  await admin.request('/demo-owner',{method:'POST',body:{key:ownerKey}});
  const create = (path,body) => admin.request('/owner/'+path,{method:'POST',body});
  const edit = (path,body) => admin.request('/owner/'+path,{method:'PATCH',body});
  const fields = {nameRu:'Тест',nameTj:'Санҷиш',slug:'example',visible:true,position:15};
  const section = await create('sections',fields);
  assert.equal(section.status,201);
  const brand = await create('brands',{...fields,sectionId:section.body.id});
  assert.equal(brand.status,201);
  const card = await create('products',{...fields,brandId:brand.body.id,kind:'card',stock:1,amount:5000,demo:true});
  assert.equal(card.status,201);
  const path = 'products/'+card.body.id;
  const publish = {revision:0,published:true};
  assert.equal((await edit(path,publish)).status,400);
  const ready = {...publish,region:'Test',denomination:'50',delivery:'activation'};
  assert.equal((await edit(path,ready)).status,400);
  assert.equal((await edit(path,{...ready,confirmed:true})).status,200);
  const visible = async () => (await admin.request('/products')).body.some(p=>p.id===card.body.id);
  assert.ok(await visible());
  assert.equal((await edit('sections/'+section.body.id,{visible:false,revision:0})).status,200);
  assert.equal(await visible(),false);
  assert.equal((await edit('sections/'+section.body.id,{visible:true,revision:1})).status,200);
  assert.equal((await edit('brands/'+brand.body.id,{visible:false,revision:0})).status,200);
  assert.equal(await visible(),false);
  assert.equal((await admin.request('/orders',{method:'POST',body:{
    productId:card.body.id,amount:5000,requestKey:randomUUID(),
  }})).status,409);
});

test('private /start reply launches the Mini App through an inline web_app button', () => {
  const url = 'https://example.test/';
  assert.deepEqual(startReply({ text: '/start abc', chat: { type: 'private', id: 42 } }, url), {
    chat_id: 42, text: 'Дӯконча / Dukoncha',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть магазин', web_app: { url } }]] },
  });
  assert.equal(startReply({ text: '/start', chat: { type: 'group', id: 42 } }, url), null);
  assert.equal(startReply({ text: '/startled', chat: { type: 'private', id: 42 } }, url), null);
});
