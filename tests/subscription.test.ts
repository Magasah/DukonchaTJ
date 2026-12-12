/** Обязательная подписка на канал и язык, общий для бота и Mini App. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, setup } from './helpers.ts';
import { bt, botLangs, fromTelegram, reasonText } from '../server/botText.ts';

const members = new Set<string>();
let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup({}, members); });
after(async () => { await h.close(); });

test('без подписки: видно экран подписки, покупать и пополнять нельзя (сервер проверяет сам)', async () => {
  const user = await h.login('4001');
  const me = (await user('/me')).body;
  assert.deepEqual(me.subscription, { channel: 'DukonchaTJ', ok: false });
  const order = await user('/orders', 'POST', { kind: 'premium', units: 3, recipient: 'someone_ok', requestKey: h.key() });
  assert.equal(order.status, 403);
  assert.equal(order.body.error, 'subscribe');
  const topup = await user('/topups', 'POST', { amount: 5000, methodId: 'alif', requestKey: h.key() });
  assert.equal(topup.body.error, 'subscribe');
  // а поддержка работает: человек может спросить, почему не пускает
  assert.equal((await user('/support/messages', 'POST', { text: 'Не пускает', requestKey: h.key() })).status, 200);
});

test('подписался → «Проверить» → можно покупать; результат кешируется', async () => {
  const user = await h.login('4002');
  assert.equal((await user('/me/subscription', 'POST', {})).body.ok, false);
  members.add('4002');
  assert.equal((await user('/me/subscription', 'POST', {})).body.ok, true);
  const before = h.lookups.count;
  assert.equal((await user('/me')).body.subscription.ok, true);
  assert.equal((await user('/topups', 'POST', { amount: 5000, methodId: 'alif', requestKey: h.key() })).status, 201);
  assert.equal(h.lookups.count, before, 'подписчика не перепроверяем на каждый запрос');
});

test('админ без подписки работает; бот не админ в канале — не запираем покупателей', async () => {
  const admin = await h.login(ADMIN);
  assert.equal((await admin('/me')).body.subscription.ok, true);
  const user = await h.login('4003');
  h.lookups.fail = true;
  assert.equal((await user('/me/subscription', 'POST', {})).body.ok, true);
  h.lookups.fail = false;
});

test('кнопку проверки нельзя долбить бесконечно', async () => {
  const user = await h.login('4004');
  const results = await Promise.all(Array.from({ length: 15 }, () => user('/me/subscription', 'POST', {})));
  assert.ok(results.some((r) => r.status === 429));
});

test('язык: tj / ru / en сохраняется и общий с ботом', async () => {
  const user = await h.login('4005');
  assert.equal((await user('/me', 'PATCH', { lang: 'en' })).status, 200);
  const me = (await user('/me')).body;
  assert.equal(me.user.lang, 'en');
  assert.equal(me.user.lang_chosen, true);
  assert.equal((await user('/me', 'PATCH', { lang: 'de' })).status, 400);
});

test('тексты бота: все языки, подстановки, причины отказа', () => {
  for (const l of botLangs) {
    assert.match(bt(l, 'topupApproved', { amount: '10 TJS', balance: '20 TJS' }), /10 TJS[\s\S]*20 TJS/);
    assert.ok(!bt(l, 'subscribeText', { channel: '@DukonchaTJ' }).includes('{'));
  }
  assert.equal(fromTelegram('tg'), 'tj');
  assert.equal(fromTelegram('ru-RU'), 'ru');
  assert.equal(fromTelegram('de'), 'en');
  assert.equal(reasonText('en', 'Деньги не поступили'), 'Payment not received');
  assert.equal(reasonText('tj', 'Своя причина'), 'Своя причина');
});
