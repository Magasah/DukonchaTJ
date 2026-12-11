import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ADMIN } from './helpers.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup(); });
after(async () => { await h.close(); });

async function topUp(call: Awaited<ReturnType<typeof h.login>>, amount: number) {
  const created = await call('/topups', 'POST', { amount, methodId: 'alif', requestKey: h.key() });
  assert.equal(created.status, 201);
  assert.equal(created.body.app_link, `https://pay.example.tj/?s=${Math.floor(amount / 100)}.${String(amount % 100).padStart(2, '0')}`);
  const sent = await call(`/topups/${created.body.id}/receipt`, 'POST', h.receipt, 'image/png');
  assert.equal(sent.status, 200);
  assert.equal(sent.body.status, 'pending');
  return created.body.id as string;
}

test('вход только с подписью Telegram', async () => {
  const bad = await fetch(h.base + '/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData: 'user=%7B%22id%22%3A1%7D&hash=' + '0'.repeat(64) }) });
  assert.equal(bad.status, 401);
  const noToken = await fetch(h.base + '/me');
  assert.equal(noToken.status, 401);
});

test('пополнение: чек → админ зачисляет ровно один раз, даже при двойном нажатии', async () => {
  const user = await h.login('1001');
  const admin = await h.login(ADMIN);
  const id = await topUp(user, 5000);
  assert.ok(h.events.includes('topup:' + id), 'админу ушло уведомление с чеком');
  // повторная отправка чека (свернули и вернулись) не ломает заявку
  const again = await user(`/topups/${id}/receipt`, 'POST', h.receipt, 'image/png');
  assert.equal(again.status, 200);
  assert.equal(h.events.filter((e) => e === 'topup:' + id).length, 1, 'уведомление не продублировано');

  const forbidden = await user(`/admin/topups/${id}/review`, 'POST', { decision: 'approved' });
  assert.equal(forbidden.status, 403);
  const results = await Promise.all(Array.from({ length: 8 }, () => admin(`/admin/topups/${id}/review`, 'POST', { decision: 'approved' })));
  assert.equal(results.filter((r) => r.body.changed).length, 1);
  assert.equal((await user('/me')).body.balance, 5000);
  const rejectLater = await admin(`/admin/topups/${id}/review`, 'POST', { decision: 'rejected', reason: 'x' });
  assert.equal(rejectLater.body.changed, false);
  assert.equal((await user('/me')).body.balance, 5000);
});

test('нельзя открыть вторую заявку, пока первая на проверке', async () => {
  const user = await h.login('1002');
  await topUp(user, 1000);
  const second = await user('/topups', 'POST', { amount: 2000, methodId: 'alif', requestKey: h.key() });
  assert.equal(second.status, 409);
  assert.equal(second.body.error, 'topup_pending');
});

test('заказ: цена с сервера, нехватка баланса, гонка 10 одновременных покупок', async () => {
  const user = await h.login('1003');
  const admin = await h.login(ADMIN);
  const catalog = (await user('/catalog')).body;
  const price = catalog.stars.packages.find((p: { units: number }) => p.units === 100).price;

  const poor = await user('/orders', 'POST', { kind: 'stars', units: 100, recipient: '@durov_test', requestKey: h.key(), expectedPrice: price });
  assert.equal(poor.status, 402);
  assert.equal(poor.body.missing, price);

  const id = await topUp(user, price);   // денег ровно на один заказ
  await admin(`/admin/topups/${id}/review`, 'POST', { decision: 'approved' });
  const wrong = await user('/orders', 'POST', { kind: 'stars', units: 100, recipient: 'durov_test', requestKey: h.key(), expectedPrice: price - 1 });
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.price, price);

  const results = await Promise.all(Array.from({ length: 10 }, () =>
    user('/orders', 'POST', { kind: 'stars', units: 100, recipient: 'durov_test', requestKey: h.key(), expectedPrice: price })));
  assert.equal(results.filter((r) => r.status === 201).length, 1, 'списали только один раз');
  assert.equal((await user('/me')).body.balance, 0);
  const order = results.find((r) => r.status === 201)!.body.order;
  assert.equal(order.status, 'paid');
  assert.equal(order.recipient, 'durov_test');

  // отмена = возврат ровно один раз
  const cancels = await Promise.all(Array.from({ length: 5 }, () => admin(`/admin/orders/${order.id}/status`, 'POST', { status: 'cancelled', reason: 'тест' })));
  assert.equal(cancels.filter((r) => r.body.changed).length, 1);
  assert.equal((await user('/me')).body.balance, price);
  const done = await admin(`/admin/orders/${order.id}/status`, 'POST', { status: 'done' });
  assert.equal(done.body.changed, false, 'отменённый заказ нельзя выполнить');
});

test('повтор запроса с тем же ключом не создаёт второй заказ', async () => {
  const user = await h.login('1004');
  const admin = await h.login(ADMIN);
  const id = await topUp(user, 100_000);
  await admin(`/admin/topups/${id}/review`, 'POST', { decision: 'approved' });
  const key = h.key();
  const body = { kind: 'premium', units: 3, recipient: 'someone_nice', requestKey: key };
  const [a, b] = await Promise.all([user('/orders', 'POST', body), user('/orders', 'POST', body)]);
  assert.deepEqual([a.status, b.status].sort(), [200, 201]);
  assert.equal(a.body.order.id, b.body.order.id);
  const orders = (await user('/orders')).body;
  assert.equal(orders.length, 1);
  assert.equal((await user('/me')).body.balance, 100_000 - orders[0].price);
});

test('чужие заказы и чеки не видны', async () => {
  const a = await h.login('1005');
  const b = await h.login('1006');
  const id = await topUp(a, 1000);
  assert.equal((await b(`/topups/${id}/receipt`)).status, 404);
  assert.equal((await b('/orders/1')).status, 404);
});

test('журнал нельзя изменить даже напрямую в базе', async () => {
  await assert.rejects(h.db.query('UPDATE ledger SET amount = amount + 1'));
  await assert.rejects(h.db.query('DELETE FROM ledger'));
});
