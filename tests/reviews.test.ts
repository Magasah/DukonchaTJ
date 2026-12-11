import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ADMIN } from './helpers.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup(); });
after(async () => { await h.close(); });

test('без принятия правил 18+ нельзя пополнить и купить', async () => {
  const kid = await h.login('5001', 'kid', false);
  const me = (await kid('/me')).body;
  assert.equal(me.needsTerms, true);
  assert.equal((await kid('/topups', 'POST', { amount: 2000, methodId: 'alif', requestKey: h.key() })).body.error, 'terms');
  assert.equal((await kid('/me/terms', 'POST', { version: 1, adult: false })).status, 400, 'без подтверждения 18+ не принимаем');
  await kid('/me/terms', 'POST', { version: 1, adult: true });
  assert.equal((await kid('/me')).body.needsTerms, false);
  assert.equal((await kid('/topups', 'POST', { amount: 2000, methodId: 'alif', requestKey: h.key() })).status, 201);
});

test('Dushanbe Drift: ID установки, алмазы/монеты/машины в продаже', async () => {
  const user = await h.login('5002');
  const shop = (await user('/shop')).body;
  const dd = shop.products.filter((p: { category_id: string }) => p.category_id === 'dushanbe-drift');
  assert.deepEqual([...new Set(dd.map((p: { section: string }) => p.section))], ['Алмазы', 'Монеты DC', 'Машины']);
  const admin = await h.login(ADMIN);
  await admin('/admin/users/5002/adjust', 'POST', { amount: 10_000, note: 'тест', requestKey: h.key() });
  const car = dd.find((p: { title: string }) => p.title === 'BMW M5 Carbon Storm');
  const bad = await user('/orders', 'POST', { kind: 'product', productId: car.id, recipient: '123', requestKey: h.key() });
  assert.equal(bad.body.error, 'recipient');
  const ok = await user('/orders', 'POST', { kind: 'product', productId: car.id, recipient: 'A1B2C3D4E5F60718293A4B5C6D7E8F90', requestKey: h.key() });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.order.recipient, 'a1b2c3d4e5f60718293a4b5c6d7e8f90');
});

test('отзыв: только после выполнения, один на заказ, окно больше не всплывает', async () => {
  const user = await h.login('5003');
  const admin = await h.login(ADMIN);
  await admin('/admin/users/5003/adjust', 'POST', { amount: 10_000, note: 'тест', requestKey: h.key() });
  const gold = (await user('/shop')).body.products.find((p: { category_id: string }) => p.category_id === 'standoff2');
  const order = (await user('/orders', 'POST', { kind: 'product', productId: gold.id, recipient: '291757423', requestKey: h.key() })).body.order;
  assert.equal((await user(`/orders/${order.id}/review`, 'POST', { rating: 5, text: 'рано' })).body.error, 'not_done');
  assert.equal((await user('/me')).body.pendingReview, null);
  await admin(`/admin/orders/${order.id}/status`, 'POST', { status: 'done' });
  assert.equal((await user('/me')).body.pendingReview.id, order.id, 'после выполнения просим оценить');
  assert.equal((await user(`/orders/${order.id}/review`, 'POST', { rating: 6 })).status, 400);
  assert.equal((await user(`/orders/${order.id}/review`, 'POST', { rating: 5, text: 'Быстро и чётко!' })).status, 200);
  assert.equal((await user(`/orders/${order.id}/review`, 'POST', { rating: 1, text: 'спам' })).body.error, 'duplicate');
  assert.equal((await user('/me')).body.pendingReview, null);
  const other = await h.login('5004');
  assert.equal((await other(`/orders/${order.id}/review`, 'POST', { rating: 1 })).status, 404, 'чужой заказ не оценить');
  const pub = (await other('/reviews')).body;
  assert.equal(pub.count, 1);
  assert.equal(pub.avg, 5);
  assert.equal(pub.items[0].text, 'Быстро и чётко!');
  assert.ok(!('username' in pub.items[0]), 'username покупателя не раскрываем');
  const list = (await admin('/admin/reviews')).body;
  await admin(`/admin/reviews/${list[0].id}`, 'PUT', { hidden: true, admin_reply: '' });
  assert.equal((await other('/reviews')).body.count, 0, 'скрытый отзыв не виден');
});
