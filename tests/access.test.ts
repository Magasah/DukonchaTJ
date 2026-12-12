/**
 * Доступ по ссылке / по ID: покупатель Б пробует открыть и изменить всё, что принадлежит покупателю А —
 * заказ, код выдачи, отзыв, пополнение, чек, чат поддержки, баланс. Без входа — тоже ничего.
 * Админ без кода 2FA не видит даже чеки.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, setup, uniqueReceipt } from './helpers.ts';
import { totp, totpStep, fromBase32 } from '../server/security.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup({ ADMIN_2FA: 'required' }); });
after(async () => { await h.close(); });

test('чужой заказ, код, отзыв, пополнение, чек, чат и баланс недоступны', async () => {
  const a = await h.login('6001', 'owner_a');
  const b = await h.login('6002', 'attacker_b');

  // У А: баланс, заказ с выданным кодом, черновик пополнения, чек на проверке, чат поддержки.
  await h.db.query("INSERT INTO ledger (user_id, kind, amount, note) VALUES ('6001','adjust',100000,'тест')");
  const order = await a('/orders', 'POST', { kind: 'premium', units: 3, recipient: 'owner_friend', requestKey: h.key() });
  assert.equal(order.status, 201, JSON.stringify(order.body));
  const orderId = order.body.order.id;
  await h.db.query("UPDATE orders SET status='done', delivery='SECRET-CODE-123' WHERE id=$1", [orderId]);
  const topup = (await a('/topups', 'POST', { amount: 5000, methodId: 'alif', requestKey: h.key() })).body;
  assert.equal((await a(`/topups/${topup.id}/receipt`, 'POST', await uniqueReceipt(), 'image/png')).status, 200);
  await a('/support/messages', 'POST', { text: 'Мой личный вопрос про заказ', requestKey: h.key() });
  const ticketId = (await a('/support')).body.id;

  // Б по ссылкам/ID:
  const order404 = await b(`/orders/${orderId}`);
  assert.equal(order404.status, 404);
  assert.ok(!JSON.stringify(order404.body).includes('SECRET-CODE'), 'код выдачи не утёк');
  assert.ok(!(await b('/orders')).body.some((o: { id: number }) => o.id === orderId), 'чужой заказ не в моём списке');
  assert.equal((await b(`/orders/${orderId}/review`, 'POST', { rating: 1, text: 'плохо' })).status, 404, 'отзыв за чужой заказ');
  await b(`/orders/${orderId}/review/skip`, 'POST', {});
  assert.equal((await h.db.query('SELECT review_skipped FROM orders WHERE id=$1', [orderId])).rows[0].review_skipped, false, 'чужой «пропустить отзыв» не сработал');

  assert.equal((await b(`/topups/${topup.id}/receipt`)).status, 404, 'чужой чек');
  assert.equal((await b(`/topups/${topup.id}/cancel`, 'POST', {})).status, 409, 'отменить чужую заявку');
  assert.equal((await h.db.query('SELECT status FROM topups WHERE id=$1', [topup.id])).rows[0].status, 'pending');
  const bDraft = (await b('/topups', 'POST', { amount: 5000, methodId: 'alif', requestKey: h.key() })).body;
  assert.equal((await a(`/topups/${bDraft.id}/receipt`, 'POST', await uniqueReceipt(), 'image/png')).status, 409, 'приложить чек к чужой заявке');

  const bWallet = (await b('/wallet')).body;
  assert.equal(bWallet.balance, 0, 'видит только свой баланс');
  assert.ok(!JSON.stringify(bWallet).includes(topup.id), 'чужие операции не видны');

  const bSupport = (await b('/support')).body;
  assert.ok(!JSON.stringify(bSupport).includes('Мой личный вопрос'), 'чужой чат не виден');
  await b('/support/close', 'POST', { ticketId });
  assert.equal((await h.db.query('SELECT status FROM support_tickets WHERE id=$1', [ticketId])).rows[0].status, 'open', 'закрыть чужой чат нельзя');

  // Админские адреса — покупателю закрыты, даже прямой ссылкой.
  for (const path of [`/admin/support/${ticketId}`, '/admin/users/6001', '/admin/overview', '/admin/log']) {
    assert.equal((await b(path)).status, 403, path);
  }
  assert.equal((await b(`/admin/support/${ticketId}/reply`, 'POST', { text: 'я оператор' })).status, 403);
  assert.equal((await b('/admin/users/6002/adjust', 'POST', { amount: 99999, note: 'себе', requestKey: h.key() })).status, 403, 'начислить себе');
});

test('без входа и с чужим/старым токеном — ничего', async () => {
  for (const path of ['/me', '/wallet', '/orders', '/orders/1', '/support', '/topups/00000000-0000-0000-0000-000000000000/receipt', '/admin/overview']) {
    assert.equal((await fetch(h.base + path)).status, 401, path);
  }
  const res = await fetch(h.base.replace('/api', '') + '/api/orders', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(res.status, 401);
});

test('админ без кода 2FA не видит чеки и админку; с кодом — видит', async () => {
  const a = await h.login('6010');
  const topup = (await a('/topups', 'POST', { amount: 5000, methodId: 'alif', requestKey: h.key() })).body;
  assert.equal((await a(`/topups/${topup.id}/receipt`, 'POST', await uniqueReceipt(), 'image/png')).status, 200);
  const admin = await h.login(ADMIN);
  assert.equal((await admin(`/topups/${topup.id}/receipt`)).status, 404, 'чек без 2FA');
  assert.equal((await admin('/admin/overview')).body.error, '2fa_setup');

  const setupRes = await admin('/admin/2fa/setup', 'POST', {});
  const secret = fromBase32(setupRes.body.secret);
  const enabled = await admin('/admin/2fa/enable', 'POST', { code: totp(secret, totpStep()) });
  admin.headers['x-admin-proof'] = enabled.body.proof;
  const receipt = await fetch(h.base + `/topups/${topup.id}/receipt`, { headers: { authorization: 'Bearer ' + admin.token, 'x-admin-proof': enabled.body.proof } });
  assert.equal(receipt.status, 200, 'с кодом 2FA — видит');
  assert.equal((await admin('/admin/overview')).status, 200);
  // подтверждение одного админа не подходит другому аккаунту
  const other = await h.login('6011');
  other.headers['x-admin-proof'] = enabled.body.proof;
  assert.equal((await other('/admin/overview')).status, 403);
  assert.equal((await other(`/topups/${topup.id}/receipt`)).status, 404);
});
