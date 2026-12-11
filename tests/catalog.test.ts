import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ADMIN } from './helpers.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup(); });
after(async () => { await h.close(); });

type ShopItem = { id: number; category_id: string; title: string; price: number; units: number | null; stock: number | null };
async function fund(userId: string, amount: number) {
  const admin = await h.login(ADMIN);
  await admin(`/admin/users/${userId}/adjust`, 'POST', { amount, note: 'тест', requestKey: h.key() });
}

test('витрина: все категории TAJSEL в продаже, цена не ниже закупки, примерная закупка помечена', async () => {
  const user = await h.login('3001');
  const shop = (await user('/shop')).body;
  const cats = shop.categories.map((c: { id: string }) => c.id);
  for (const id of ['standoff2', 'roblox', 'pubg', 'tiktok', 'nft', 'cpm2']) assert.ok(cats.includes(id), id);
  const tiktok100 = shop.products.find((p: ShopItem) => p.category_id === 'tiktok' && p.units === 100);
  assert.equal(tiktok100.price, 1300, 'цена как в TAJSEL');
  const estimated = (await (await h.login(ADMIN))('/admin/catalog')).body.products.filter((p: { problem: string }) => p.problem === 'cost_estimated');
  assert.ok(estimated.length >= 12, 'TikTok/NFT/CPM2 помечены «уточните закупку»');
  assert.ok(!('markup_bps' in shop.categories[0]), 'наценку наружу не отдаём');
  const admin = await h.login(ADMIN);
  const all = (await admin('/admin/catalog')).body.products;
  for (const p of all.filter((x: { calc: unknown }) => x.calc)) assert.ok(p.calc.profit >= 100 && p.calc.price > p.calc.cost);
  const gold = shop.products.find((p: ShopItem) => p.category_id === 'standoff2' && p.units === 100);
  // 189 ₽ × 0,1138 = 21,51 TJS закупка → +8% = 23,23 → вверх до целого: 24 TJS (как в TAJSEL)
  assert.equal(gold.price, 2400);
});

test('админ не может включить товар без закупки или с ценой ниже минимальной', async () => {
  const admin = await h.login(ADMIN);
  const tik = (await admin('/admin/catalog')).body.products.find((p: { category_id: string; units: number }) => p.category_id === 'tiktok' && p.units === 100);
  const base = { ...tik, active: true, cost_dirams: null, cost_kop: null };
  const noCost = await admin(`/admin/products/${tik.id}`, 'PUT', base);
  assert.equal(noCost.body.error, 'no_cost');
  const low = await admin(`/admin/products/${tik.id}`, 'PUT', { ...base, cost_dirams: 1250, price_fixed: 1300 });
  assert.equal(low.body.error, 'below_cost', 'закупка 12,50 + 1 TJS прибыли > 13 TJS');
  const ok = await admin(`/admin/products/${tik.id}`, 'PUT', { ...base, cost_dirams: 1000, price_fixed: 1300 });
  assert.equal(ok.status, 200);
  const shop = (await (await h.login('3002'))('/shop')).body;
  assert.equal(shop.products.find((p: ShopItem) => p.id === tik.id).price, 1300);
});

test('CPM2: одна машина — 5 одновременных покупок, продаётся один раз; отмена возвращает на склад', async () => {
  const admin = await h.login(ADMIN);
  const car = (await admin('/admin/catalog')).body.products.find((p: { category_id: string }) => p.category_id === 'cpm2');
  assert.equal((await admin(`/admin/products/${car.id}`, 'PUT', { ...car, active: true, cost_dirams: 5000 })).status, 200);
  const buyers = await Promise.all(['3101', '3102', '3103', '3104', '3105'].map(async (id) => { await h.login(id); await fund(id, 20000); return h.login(id); }));
  const bad = await buyers[0]('/orders', 'POST', { kind: 'product', productId: car.id, recipient: 'abc', requestKey: h.key() });
  assert.equal(bad.body.error, 'recipient', 'ID игрока — только цифры');
  const results = await Promise.all(buyers.map((b) => b('/orders', 'POST', { kind: 'product', productId: car.id, recipient: '291757423', requestKey: h.key(), expectedPrice: 8000 })));
  const won = results.filter((r) => r.status === 201);
  assert.equal(won.length, 1);
  assert.ok(results.filter((r) => r.status !== 201).every((r) => r.body.error === 'unavailable'));
  assert.ok(!(await buyers[1]('/shop')).body.products.some((p: ShopItem) => p.id === car.id), 'проданная машина пропала с витрины');
  await admin(`/admin/orders/${won[0].body.order.id}/status`, 'POST', { status: 'cancelled', reason: 'тест' });
  assert.ok((await buyers[1]('/shop')).body.products.some((p: ShopItem) => p.id === car.id), 'после отмены снова в продаже');
});

test('Robux: выдача кодом — без кода не закрыть, код видит только покупатель', async () => {
  const user = await h.login('3201');
  await fund('3201', 100_000);
  const admin = await h.login(ADMIN);
  const robux = (await user('/shop')).body.products.find((p: ShopItem) => p.category_id === 'roblox');
  const order = (await user('/orders', 'POST', { kind: 'product', productId: robux.id, recipient: '', requestKey: h.key() })).body.order;
  assert.equal(order.status, 'paid');
  const noCode = await admin(`/admin/orders/${order.id}/status`, 'POST', { status: 'done' });
  assert.equal(noCode.body.error, 'delivery_required');
  await admin(`/admin/orders/${order.id}/status`, 'POST', { status: 'done', delivery: 'RBX-1234-5678' });
  const mine = (await user(`/orders/${order.id}`)).body;
  assert.equal(mine.delivery, 'RBX-1234-5678');
  assert.equal(mine.redeem_url, 'https://www.roblox.com/redeem');
  const other = await (await h.login('3202'))(`/orders/${order.id}`);
  assert.equal(other.status, 404);
});
