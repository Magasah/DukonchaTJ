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

test('проверка подписки: сетевой сбой повторяется и не тревожит админа; ошибка настройки — одно сообщение в час', async () => {
  const { createMembership } = await import('../server/membership.ts');
  const alerts: string[] = [];
  let calls = 0;
  const flaky = createMembership(h.db, async () => { if (calls++ === 0) throw Object.assign(new Error("Network request for 'getChatMember' failed!"), { name: 'HttpError' }); return { status: 'member' }; }, (m) => alerts.push(m));
  assert.equal(await flaky.isMember('DukonchaTJ', '1'), true, 'со второй попытки получилось');
  assert.equal(alerts.length, 0);
  const setup = createMembership(h.db, async () => { throw Object.assign(new Error('Bad Request: member list is inaccessible'), { name: 'GrammyError', error_code: 400 }); }, (m) => alerts.push(m));
  for (let i = 0; i < 5; i++) assert.equal(await setup.isMember('DukonchaTJ', '1'), null);
  assert.equal(alerts.length, 1);
  assert.match(alerts[0], /админом канала/);
});

test('проверка подписки: PARTICIPANT_ID_INVALID — просто «не подписан», без тревоги админу', async () => {
  const { createMembership } = await import('../server/membership.ts');
  const alerts: string[] = [];
  const unknown = createMembership(h.db, async () => {
    throw Object.assign(new Error("Call to 'getChatMember' failed! (400: Bad Request: PARTICIPANT_ID_INVALID)"),
      { name: 'GrammyError', error_code: 400, description: 'Bad Request: PARTICIPANT_ID_INVALID' });
  }, (m) => alerts.push(m));
  for (let i = 0; i < 3; i++) assert.equal(await unknown.isMember('DukonchaTJ', '1'), false);
  assert.equal(await unknown.check('1', 'DukonchaTJ', true), false, 'экран подписки покажется, а не пропустит без проверки');
  assert.equal(alerts.length, 0);
});
