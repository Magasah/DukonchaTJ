/** Танга: задания и розыгрыши (честный выбор победителя). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ADMIN, setup } from './helpers.ts';
import { pickWinners } from '../server/coins.ts';

const members = new Set<string>(['2001']);
let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup({}, members); });
after(async () => { await h.close(); });

test('задание: награда только подписчику канала и только один раз', async () => {
  const a = await h.login('2001');
  const b = await h.login('2002');
  const task = (await a('/coins')).body.tasks[0];
  const results = await Promise.all(Array.from({ length: 5 }, () => a(`/coins/tasks/${task.id}/claim`, 'POST', {})));
  assert.equal(results.filter((r) => r.body.reward > 0).length, 1);
  assert.equal((await a('/me')).body.coins, task.reward);
  const no = await b(`/coins/tasks/${task.id}/claim`, 'POST', {});
  assert.equal(no.status, 409);
  assert.equal(no.body.error, 'not_member');
});

test('розыгрыш: бесплатный билет один, билеты за танга с лимитом, победитель проверяем по seed', async () => {
  members.add('2011'); members.add('2012'); members.add('2013');
  const admin = await h.login(ADMIN);
  const users = await Promise.all(['2011', '2012', '2013'].map((id) => h.login(id)));
  await admin('/admin/users/2011/coins', 'POST', { amount: 1000, note: 'тест', requestKey: h.key() });
  const created = await admin('/admin/giveaways', 'POST', { title: 'Тест', prize: '100 Stars', ends_at: new Date(Date.now() + 3600_000).toISOString(),
    winners_count: 2, ticket_price: 100, max_tickets: 3, prize_coins: 50 });
  const id = created.body.id;
  const forbidden = await users[0]('/admin/giveaways', 'POST', {});
  assert.equal(forbidden.status, 403);

  for (const u of users) assert.equal((await u(`/giveaways/${id}/join`, 'POST', { count: 0, requestKey: h.key() })).status, 200);
  assert.equal((await users[0](`/giveaways/${id}/join`, 'POST', { count: 0, requestKey: h.key() })).body.error, 'duplicate', 'второй бесплатный нельзя');
  const key = h.key();
  await Promise.all(Array.from({ length: 4 }, () => users[0](`/giveaways/${id}/join`, 'POST', { count: 2, requestKey: key })));
  assert.equal((await users[0]('/me')).body.coins, 800, 'двойное нажатие — одна покупка');
  assert.equal((await users[0](`/giveaways/${id}/join`, 'POST', { count: 2, requestKey: h.key() })).body.error, 'max_tickets');
  assert.equal((await users[1](`/giveaways/${id}/join`, 'POST', { count: 1, requestKey: h.key() })).body.error, 'coins', 'без танга — нельзя');

  const view = (await users[0](`/giveaways/${id}`)).body;
  assert.equal(view.tickets, 5);
  assert.equal(view.mine, 3);
  assert.equal(view.seed, null, 'seed скрыт до розыгрыша');
  assert.ok(!JSON.stringify(view.entries).includes('2012'), 'id участников не раскрываются');

  assert.equal((await admin(`/admin/giveaways/${id}/draw`, 'POST', {})).body.error, 'not_ended');
  await h.db.query("UPDATE giveaways SET ends_at = now() - interval '1 minute' WHERE id=$1", [id]);
  assert.equal((await users[1](`/giveaways/${id}/join`, 'POST', { count: 0, requestKey: h.key() })).body.error, 'ended');
  const draws = await Promise.all(Array.from({ length: 3 }, () => admin(`/admin/giveaways/${id}/draw`, 'POST', {})));
  assert.equal(draws.filter((d) => d.status === 200).length, 1, 'розыгрыш один раз');
  const done = (await users[2](`/giveaways/${id}`)).body;
  assert.equal(done.winners.length, 2);
  assert.equal(createHash('sha256').update(done.seed).digest('hex'), done.seed_hash, 'seed совпадает с опубликованным хешем');
  // Любой повторит расчёт по seed и списку участников.
  const rows = (await h.db.query('SELECT user_id::text, SUM(count)::int AS tickets FROM giveaway_tickets WHERE giveaway_id=$1 GROUP BY user_id ORDER BY MIN(id)', [id])).rows;
  const again = pickWinners(done.seed, rows, 2);
  assert.deepEqual(done.winners.map((w: { user_id: string }) => w.user_id), again);
  for (const w of again) assert.ok(h.events.includes('won:' + w));
  const prized = (await h.db.query("SELECT COUNT(*)::int AS n FROM coin_ledger WHERE kind='prize' AND ref=$1", [String(id)])).rows[0].n;
  assert.equal(prized, 2);
});

test('pickWinners: детерминирован и учитывает число билетов', () => {
  const entries = [{ user_id: 'a', tickets: 1 }, { user_id: 'b', tickets: 99 }];
  let b = 0;
  for (let i = 0; i < 200; i++) if (pickWinners('seed' + i, entries, 1)[0] === 'b') b++;
  assert.ok(b > 180);
  assert.deepEqual(pickWinners('x', entries, 2), pickWinners('x', entries, 2));
  assert.equal(pickWinners('x', entries, 5).length, 2);
});

test('таблица лидеров: место по приглашениям, без id; призы прошлого месяца — один раз', async () => {
  const { payLeaderPrizes, monthStart } = await import('../server/coins.ts');
  for (const id of ['2101', '2102', '2103']) await h.login(id);
  const prev = monthStart(-1).from;
  // 2101 пригласил двоих, 2102 — одного (в прошлом месяце)
  await h.db.query(`INSERT INTO coin_ledger (user_id, amount, kind, ref, created_at) VALUES
    (2101, 300, 'referral', 'a1', $1::timestamptz + interval '1 day'), (2101, 300, 'referral', 'a2', $1::timestamptz + interval '2 day'),
    (2102, 300, 'referral', 'b1', $1::timestamptz + interval '3 day')`, [prev]);
  const first = await payLeaderPrizes(h.db);
  assert.deepEqual(first.map((w) => [w.user_id, w.place, w.coins]), [['2101', 1, 1000], ['2102', 2, 500]]);
  assert.equal((await payLeaderPrizes(h.db)).length, 0, 'второй раз не платит');
  // текущий месяц
  await h.db.query("INSERT INTO coin_ledger (user_id, amount, kind, ref) VALUES (2103, 300, 'referral', 'c1')");
  const me = await h.login('2103');
  const board = (await me('/coins/leaderboard')).body;
  assert.equal(board.referrals.top[0].me, true);
  assert.equal(board.referrals.me.place, 1);
  assert.ok(!JSON.stringify(board).includes('2101'), 'id не раскрываются');
});

test('правила танга: можно уменьшать, ошибка называет поле', async () => {
  const admin = await h.login(ADMIN);
  const cur = (await admin('/admin/coins')).body.settings;
  const smaller = { ...cur, cashbackBps: 50, checkin: [1, 1, 1, 1, 1, 1, 5], referrerReward: 0, expireDays: 7, leaderPrizes: [0, 0, 0] };
  const ok = await admin('/admin/coins/settings', 'PUT', smaller);
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal((await admin('/admin/coins')).body.settings.expireDays, 7);
  const bad = await admin('/admin/coins/settings', 'PUT', { ...smaller, cashbackBps: 5000 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.field, 'cashbackBps');
  await admin('/admin/coins/settings', 'PUT', cur);
});
