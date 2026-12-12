import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ADMIN } from './helpers.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup(); });
after(async () => { await h.close(); });

test('DC City: минимум 10 TJS и комиссия 1% сверху (10 TJS → перевести 10,10)', async () => {
  const user = await h.login('2001');
  const low = await user('/topups', 'POST', { amount: 999, methodId: 'dc', requestKey: h.key() });
  assert.equal(low.status, 400);
  assert.equal(low.body.error, 'min_amount');
  const ok = await user('/topups', 'POST', { amount: 1000, methodId: 'dc', requestKey: h.key() });
  assert.equal(ok.status, 201);
  assert.equal(ok.body.fee, 10);
  assert.equal(ok.body.pay_amount, 1010);
  const big = await user('/topups', 'POST', { amount: 10000, methodId: 'dc', requestKey: h.key() });
  assert.equal(big.body.pay_amount, 10100, '100 TJS → 101 TJS');
  // На баланс приходит сумма без комиссии.
  const admin = await h.login(ADMIN);
  await user(`/topups/${big.body.id}/receipt`, 'POST', h.receipt, 'image/png');
  await admin(`/admin/topups/${big.body.id}/review`, 'POST', { decision: 'approved' });
  assert.equal((await user('/me')).body.balance, 10000);
});

test('банк «временно не работает»: виден, но выбрать нельзя', async () => {
  const user = await h.login('2002');
  const admin = await h.login(ADMIN);
  const methods = (await admin('/admin/methods')).body;
  const dc = methods.find((m: { id: string }) => m.id === 'dc');
  const saved = await admin('/admin/methods/dc', 'PUT', { ...dc, status: 'paused', paused_text: 'Технические работы банка' });
  assert.equal(saved.status, 200);
  const wallet = (await user('/wallet')).body;
  assert.equal(wallet.methods.find((m: { id: string }) => m.id === 'dc').status, 'paused');
  const attempt = await user('/topups', 'POST', { amount: 2000, methodId: 'dc', requestKey: h.key() });
  assert.equal(attempt.status, 409);
  assert.equal(attempt.body.error, 'method_paused');
  await admin('/admin/methods/dc', 'PUT', { ...dc, status: 'active' });
});

test('режим обслуживания: покупки закрыты, поддержка и админ работают', async () => {
  const user = await h.login('2003');
  const admin = await h.login(ADMIN);
  const app = (await admin('/admin/app')).body;
  await admin('/admin/app', 'PUT', { ...app, maintenance: true, maintenanceText: 'Скоро вернёмся' });
  await new Promise((r) => setTimeout(r, 3100)); // кэш настроек 3 с
  const config = await (await fetch(h.base + '/config')).json();
  assert.equal(config.maintenance, true);
  const blocked = await user('/topups', 'POST', { amount: 2000, methodId: 'alif', requestKey: h.key() });
  assert.equal(blocked.status, 503);
  const support = await user('/support/messages', 'POST', { text: 'Когда заработает?', requestKey: h.key() });
  assert.equal(support.status, 200);
  const adminAction = await admin('/admin/app', 'PUT', { ...app, maintenance: false });
  assert.equal(adminAction.status, 200);
});

test('поддержка: вопрос → админ отвечает → закрывает чат; повтор не дублирует', async () => {
  const user = await h.login('2004');
  const admin = await h.login(ADMIN);
  const key = h.key();
  const first = await user('/support/messages', 'POST', { text: 'Не пришли звёзды', requestKey: key, transcript: ['Вопрос помощнику: где заказ'] });
  await user('/support/messages', 'POST', { text: 'Не пришли звёзды', requestKey: key });
  const ticketId = first.body.id;
  assert.equal(first.body.messages.filter((m: { author: string }) => m.author === 'user').length, 1);
  assert.ok(h.events.includes('support:' + ticketId));
  const list = (await admin('/admin/support')).body;
  assert.ok(list.some((t: { id: number; unread_admin: number }) => t.id === ticketId && t.unread_admin === 1));
  await admin(`/admin/support/${ticketId}/reply`, 'POST', { text: 'Проверяем, 5 минут' });
  assert.ok(h.events.includes('reply:2004'));
  const mine = (await user('/support')).body;
  assert.equal(mine.messages.at(-1).author, 'admin');
  await admin(`/admin/support/${ticketId}/close`, 'POST', {});
  const reply = await admin(`/admin/support/${ticketId}/reply`, 'POST', { text: 'ещё' });
  assert.equal(reply.status, 409);
  // новый вопрос открывает новый чат
  const again = await user('/support/messages', 'POST', { text: 'Ещё вопрос', requestKey: h.key() });
  assert.notEqual(again.body.id, ticketId);
});

test('профиль пользователя и ручная корректировка баланса', async () => {
  const user = await h.login('2005', 'vip_user');
  const admin = await h.login(ADMIN);
  assert.equal((await user('/admin/users')).status, 403);
  const found = (await admin('/admin/users?q=@vip')).body;
  assert.equal(found[0].id, '2005');
  const key = h.key();
  const [a, b] = await Promise.all([
    admin('/admin/users/2005/adjust', 'POST', { amount: 1500, note: 'Бонус', requestKey: key }),
    admin('/admin/users/2005/adjust', 'POST', { amount: 1500, note: 'Бонус', requestKey: key })]);
  assert.equal(a.status, 200); assert.equal(b.status, 200);
  assert.equal((await user('/me')).body.balance, 1500, 'бонус начислен один раз');
  const minus = await admin('/admin/users/2005/adjust', 'POST', { amount: -2000, note: 'Ошибка', requestKey: h.key() });
  assert.equal(minus.status, 402, 'в минус не уходим');
  const profile = (await admin('/admin/users/2005')).body;
  assert.equal(profile.user.username, 'vip_user');
  assert.equal(profile.ledger.length, 1);
  // блокировка: покупать нельзя, писать в поддержку можно
  await admin('/admin/users/2005/block', 'POST', { blocked: true, reason: 'спам' });
  assert.equal((await user('/me')).status, 401, 'блокировка сразу отзывает старые сессии');
  const again = await h.login('2005', 'vip_user', false);   // Mini App сам перевходит по initData
  const order = await again('/orders', 'POST', { kind: 'premium', units: 3, recipient: 'someone_ok', requestKey: h.key() });
  assert.equal(order.status, 403);
  assert.equal((await again('/support/messages', 'POST', { text: 'Почему?', requestKey: h.key() })).status, 200);
});

test('баннеры: сезонные и рекламные с периодом показа', async () => {
  const admin = await h.login(ADMIN);
  const base = { subtitle: '', image: '/banners/stars.webp', link: '#/stars', is_ad: true, advertiser: 'Shop X', active: true, position: 0, season: 'all' };
  await admin('/admin/banners', 'POST', { ...base, title: 'Реклама сейчас', starts_at: null, ends_at: new Date(Date.now() + 86_400_000).toISOString() });
  await admin('/admin/banners', 'POST', { ...base, title: 'Реклама завтра', starts_at: new Date(Date.now() + 86_400_000).toISOString(), ends_at: null });
  const bad = await admin('/admin/banners', 'POST', { ...base, title: 'x', link: 'javascript:alert(1)', starts_at: null, ends_at: null });
  assert.equal(bad.status, 400);
  const config = await (await fetch(h.base + '/config')).json();
  const titles = config.banners.map((b: { title: string }) => b.title);
  assert.ok(titles.includes('Реклама сейчас'));
  assert.ok(!titles.includes('Реклама завтра'));
  assert.ok(!titles.includes('Новогодние Stars'), 'зимний баннер только в зимнем стиле');
});
