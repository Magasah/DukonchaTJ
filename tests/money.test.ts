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

/* ---------- танга: батарейка оплачивает только сервисный сбор ---------- */
test('батарейка: цена товара всегда деньгами, сбор — деньгами или танга целиком; отмена возвращает и то и другое один раз', async () => {
  const { saveCoinSettings, getCoinSettings } = await import('../server/coins.ts');
  const before = await getCoinSettings(h.db);
  await saveCoinSettings(h.db, { ...before, feeFixed: 150, feeBps: 100 });   // 1,50 TJS + 1% от цены
  try {
    const user = await h.login('1301');
    const admin = await h.login(ADMIN);
    const id = await topUp(user, 50000);
    await admin(`/admin/topups/${id}/review`, 'POST', { decision: 'approved' });
    const price = (await user('/catalog')).body.stars.packages.find((p: { units: number }) => p.units === 100).price;
    const fee = 150 + Math.ceil(price / 100);
    const base = { kind: 'stars', units: 100, recipient: '@coins_test', expectedPrice: price };

    // Клиент не показал сбор — заказ не создаётся, сервер называет сбор.
    const blind = await user('/orders', 'POST', { ...base, requestKey: h.key() });
    assert.equal(blind.status, 409);
    assert.equal(blind.body.fee, fee);
    // Танга нет — батарейкой нельзя, ничего не списано.
    const empty = await user('/orders', 'POST', { ...base, requestKey: h.key(), expectedFee: fee, feeCoins: true });
    assert.equal(empty.status, 409);
    assert.equal(empty.body.error, 'coins');
    assert.equal((await user('/me')).body.balance, 50000, 'при ошибке ничего не списано');
    // Старое поле скидки игнорируется: цену танга больше не уменьшают.
    const cash = (await user('/orders', 'POST', { ...base, requestKey: h.key(), expectedFee: fee, coins: 999 })).body.order;
    assert.equal(cash.coins, 0);
    assert.equal(cash.fee, fee);
    assert.equal(cash.fee_coins, 0);
    assert.equal((await user('/me')).body.balance, 50000 - price - fee, 'сбор деньгами');

    await admin('/admin/users/1301/coins', 'POST', { amount: fee * 2 + 5, note: 'тест', requestKey: h.key() });
    assert.equal((await user('/me')).body.charges, 2, 'заряд — по фиксированной части сбора');
    const key = h.key();
    const orders = await Promise.all(Array.from({ length: 5 }, () => user('/orders', 'POST', { ...base, requestKey: key, expectedFee: fee, feeCoins: true })));
    assert.equal(new Set(orders.map((o) => o.body.order.id)).size, 1, 'один заказ на один ключ');
    const order = orders[0].body.order;
    assert.equal(order.fee_coins, fee);
    let me = (await user('/me')).body;
    assert.equal(me.balance, 50000 - price - fee - price, 'цена товара — деньгами, сбор — батарейкой');
    assert.equal(me.coins, fee + 5);
    const row = (await h.db.query('SELECT profit FROM orders WHERE id=$1', [order.id])).rows[0];
    assert.ok(row.profit >= 100, 'прибыль не ниже minProfit и без сбора');

    await Promise.all(Array.from({ length: 4 }, () => admin(`/admin/orders/${order.id}/status`, 'POST', { status: 'cancelled', reason: 'test' })));
    await admin(`/admin/orders/${cash.id}/status`, 'POST', { status: 'cancelled', reason: 'test' });
    me = (await user('/me')).body;
    assert.equal(me.balance, 50000, 'деньги (цена + сбор) вернулись ровно один раз');
    assert.equal(me.coins, fee * 2 + 5, 'танга сбора вернулись ровно один раз');
    // Сбор можно оплатить батарейкой, только если её не меньше сбора — частичной оплаты нет.
    await assert.rejects(h.db.query('UPDATE orders SET fee_coins = 1 WHERE id=$1', [cash.id]), /fee_coins|check/i);
  } finally {
    await saveCoinSettings(h.db, before);
  }
});

test('танга: кешбэк 2% с оплаченной деньгами части — один раз; друг получает награду за первый заказ', async () => {
  const { setReferrer } = await import('../server/coins.ts');
  const inviter = await h.login('1311');
  const friend = await h.login('1312');
  const admin = await h.login(ADMIN);
  assert.equal(await setReferrer(h.db, '1312', 'ref_1312'), false, 'себя пригласить нельзя');
  assert.equal(await setReferrer(h.db, '1312', 'ref_1311'), true);
  assert.equal(await setReferrer(h.db, '1312', 'ref_1001'), false, 'пригласившего не перепишешь');
  const id = await topUp(friend, 50000);
  await admin(`/admin/topups/${id}/review`, 'POST', { decision: 'approved' });
  const price = (await friend('/catalog')).body.stars.packages.find((p: { units: number }) => p.units === 100).price;
  const order = (await friend('/orders', 'POST', { kind: 'stars', units: 100, recipient: '@ref_test', requestKey: h.key(), expectedPrice: price })).body.order;
  await Promise.all(Array.from({ length: 4 }, () => admin(`/admin/orders/${order.id}/status`, 'POST', { status: 'done' })));
  assert.equal((await friend('/me')).body.coins, Math.floor(price * 200 / 10000) + 100, 'кешбэк + бонус приглашённому');
  assert.equal((await inviter('/me')).body.coins, 300, 'пригласившему — 300 за первый заказ друга');
  // второй заказ друга: снова кешбэк, но не награда за приглашение
  const second = (await friend('/orders', 'POST', { kind: 'stars', units: 100, recipient: '@ref_test', requestKey: h.key(), expectedPrice: price })).body.order;
  await admin(`/admin/orders/${second.id}/status`, 'POST', { status: 'done' });
  assert.equal((await inviter('/me')).body.coins, 300);
});

test('танга: ежедневный вход — один раз в день даже при гонке; баланс танга не уходит в минус', async () => {
  const user = await h.login('1321');
  const results = await Promise.all(Array.from({ length: 6 }, () => user('/coins/checkin', 'POST', {})));
  assert.equal(results.filter((r) => r.body.already === false).length, 1);
  const overview = (await user('/coins')).body;
  assert.equal(overview.balance, overview.checkin.rewards[0]);
  assert.equal(overview.checkin.done, true);
  await assert.rejects(h.db.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES (1321, -1000, 'spend', 'x')"), /insufficient coins/);
  await assert.rejects(h.db.query("UPDATE coin_ledger SET amount=99999 WHERE user_id=1321"), /append-only/);
});
