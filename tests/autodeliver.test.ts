/** Автовыдача Stars/Premium через Fragment: деньги уходят ровно один раз, в минус не продаём, сбои сети не дают двойной оплаты. */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, setup } from './helpers.ts';
import { createAutoDelivery, saveAutoSettings, tonCostDirams, defaultAutoSettings, type AutoHooks } from '../server/autodeliver.ts';
import { FragmentError, type FragmentClient, type Quote, type TonWallet } from '../server/fragment.ts';
import { adjustBalance, createOrder, setOrderStatus, AppError } from '../server/store.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup({ ADMIN_2FA: 'optional' }); });
after(async () => { await h.close(); });

const TON = 1_000_000_000n;
const FRAGMENT_ADDR = 'EQBAjaOyi2wGWlk-EDkSabqqnF-MrrwMadnwqrurKpkla9nE';

/** Фейковый блокчейн: перевод «исполняется» при broadcast, если не включён обрыв сети. */
function fakeWorld() {
  const world = {
    seqno: 0, balance: 20n * TON, dropBroadcast: false, steal: false, quoteNano: 550_000_000n, quoteError: null as FragmentError | null,
    broadcasts: [] as string[], chain: [] as { dest: string; tonNano: bigint; payload: string; hash: string; utime: number }[], quotes: 0, offset: 0,
    alerts: [] as string[], changed: [] as number[], updated: [] as number[],
  };
  const now = () => Date.now() + world.offset;
  const fragment: FragmentClient = {
    async check() { return { telegram: true, wallet: true, relogged: false }; },
    async quote(_kind, username, units): Promise<Quote> {
      world.quotes++;
      if (world.quoteError) throw world.quoteError;
      return { reqId: 'req' + world.quotes, recipientName: username, dest: FRAGMENT_ADDR, tonNano: world.quoteNano, payload: `Ref#${world.quotes}:${units}`, validUntil: Math.floor(now() / 1000) + 600 };
    },
  };
  const wallet: TonWallet = {
    address: 'UQtest', version: 'v5r1',
    async balance() { return world.balance; },
    async seqno() { return world.seqno; },
    async sign(q, seqno, expiresAt) { return { boc: JSON.stringify({ dest: q.dest, tonNano: q.tonNano.toString(), payload: q.payload, seqno, expiresAt }), seqno, expiresAt }; },
    async broadcast(boc) {
      world.broadcasts.push(boc);
      if (world.dropBroadcast) throw new Error('network down');
      const m = JSON.parse(boc);
      if (m.seqno !== world.seqno || Math.floor(now() / 1000) > m.expiresAt) return;   // устаревший/повторный — сеть не примет
      world.seqno++;
      world.balance -= BigInt(m.tonNano);
      if (!world.steal) world.chain.push({ dest: m.dest, tonNano: BigInt(m.tonNano), payload: m.payload, hash: 'h' + world.chain.length, utime: Math.floor(now() / 1000) });
    },
    async findTransfer(dest, tonNano, payload) { return world.chain.find((t) => t.dest === dest && t.tonNano === tonNano && t.payload === payload)?.hash ?? null; },
    account() { return { address: '0:00', chain: '-239', walletStateInit: '', publicKey: '' }; },
    tonProof() { return ''; },
  };
  const hooks: AutoHooks = {
    async changed(id) { world.changed.push(id); },
    async orderUpdated(id) { world.updated.push(id); },
    async alert(text) { world.alerts.push(text); },
  };
  const auto = createAutoDelivery(h.db, { fragment, wallet, tonRubMicro: async () => 300_000_000n, hooks, now, confirmPollMs: 0 });
  return { world, auto };
}

let userSeq = 0;
async function order(kind: 'stars' | 'premium' = 'stars') {
  const id = String(8_800_000 + ++userSeq);
  const user = await h.login(id);
  await adjustBalance(h.db, id, ADMIN, 100_000, 'тест', h.key());
  const units = kind === 'stars' ? 100 : 3;
  const price = (await user('/quote', 'POST', { kind, units })).body.price;
  const { order: o } = await createOrder(h.db, id, { kind, units, recipient: 'durov_test', requestKey: h.key(), expectedPrice: price, expectedFee: 0 });
  return { id: o.id as number, userId: id };
}
const job = async (id: number) => (await h.db.query('SELECT * FROM fragment_jobs WHERE order_id=$1', [id])).rows[0];
const orderRow = async (id: number) => (await h.db.query('SELECT * FROM orders WHERE id=$1', [id])).rows[0];
const ledgerSum = async (userId: string) => Number((await h.db.query('SELECT COALESCE(SUM(amount),0)::int AS s FROM ledger WHERE user_id=$1', [userId])).rows[0].s);

beforeEach(async () => {
  await h.db.query('DELETE FROM fragment_jobs');
  await saveAutoSettings(h.db, defaultAutoSettings);
});

test('себестоимость TON → дирамы: целыми, округление вверх', () => {
  // 0,55 TON × 300 ₽ × 0,1138 сомони = 18,777 TJS → 1878 дирам
  assert.equal(tonCostDirams(550_000_000n, 300_000_000n, 113_800), 1878);
  assert.equal(tonCostDirams(1n, 1n, 1), 1, 'любая копейка округляется вверх');
});

test('полуавтомат: цена → «Оплатить» дважды одновременно → один перевод → заказ выполнен', async () => {
  const { world, auto } = fakeWorld();
  const o = await order();
  await auto.onOrder(o.id);
  let j = await job(o.id);
  assert.equal(j.status, 'quoted');
  assert.equal(j.cost_dirams, 1878);
  assert.ok(j.profit_dirams >= 0);
  assert.equal(world.broadcasts.length, 0, 'в полуавтомате без нажатия не платим');

  const results = await Promise.allSettled([auto.pay(o.id, ADMIN), auto.pay(o.id, ADMIN), auto.pay(o.id, ADMIN)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled' && r.value?.status === 'sent').length, 1, 'платит ровно одно нажатие');
  for (const r of results) if (r.status === 'rejected') assert.ok(r.reason instanceof AppError);
  assert.equal(world.seqno, 1);
  assert.equal((await orderRow(o.id)).status, 'processing');

  await auto.recover();
  j = await job(o.id);
  assert.equal(j.status, 'confirmed');
  const done = await orderRow(o.id);
  assert.equal(done.status, 'done');
  assert.match(done.delivery, /Fragment/);
  await assert.rejects(auto.pay(o.id, ADMIN), (e: AppError) => e.code === 'job_state', 'повторно не платим');
  assert.equal(world.seqno, 1);
});

test('в минус не продаём: дорогой Fragment → вручную, оплатить нельзя', async () => {
  const { world, auto } = fakeWorld();
  world.quoteNano = 5n * TON;   // ≈ 170 TJS за 100 звёзд
  const o = await order();
  await auto.onOrder(o.id);
  const j = await job(o.id);
  assert.equal(j.status, 'manual');
  assert.match(j.error, /Невыгодно/);
  await assert.rejects(auto.pay(o.id, ADMIN), (e: AppError) => e.code === 'job_state');
  assert.equal(world.broadcasts.length, 0);
});

test('Fragment не нашёл получателя / вход устарел → вручную + тревога админу', async () => {
  const { world, auto } = fakeWorld();
  world.quoteError = new FragmentError('telegram', 'Нужен вход Telegram');
  const o = await order();
  await auto.onOrder(o.id);
  assert.equal((await job(o.id)).status, 'manual');
  assert.ok(world.alerts.some((a) => a.includes('FRAGMENT_COOKIES')), 'просим cookies только когда бот не смог войти сам');
  world.quoteError = null;
  await auto.retry(o.id);
  assert.equal((await job(o.id)).status, 'quoted', '«Ещё раз» после входа работает');
});

test('после оплаты Fragment отменить заказ с возвратом нельзя; до оплаты — можно, и платить уже нечего', async () => {
  const { world, auto } = fakeWorld();
  const a = await order();
  await auto.onOrder(a.id);
  world.dropBroadcast = true;   // перевод «в пути»
  await auto.pay(a.id, ADMIN);
  const before = await ledgerSum(a.userId);
  await assert.rejects(setOrderStatus(h.db, a.id, ADMIN, 'cancelled', 'x'), (e: AppError) => e.code === 'autopaid');
  assert.equal(await ledgerSum(a.userId), before, 'деньги покупателю не вернулись дважды');

  const b = await order();
  const { auto: auto2 } = fakeWorld();
  await auto2.onOrder(b.id);
  await setOrderStatus(h.db, b.id, ADMIN, 'cancelled', 'покупатель передумал');
  await h.db.query("UPDATE fragment_jobs SET status='confirmed', tx_hash='t' WHERE order_id=$1", [a.id]);   // освободить кошелёк
  await assert.rejects(auto2.pay(b.id, ADMIN), (e: AppError) => e.code === 'order_closed');
  assert.equal((await job(b.id)).status, 'manual');
});

test('обрыв сети: тот же перевод досылается, истёкший — «не прошёл», новая оплата идёт с новым seqno', async () => {
  const { world, auto } = fakeWorld();
  const o = await order();
  await auto.onOrder(o.id);
  world.dropBroadcast = true;
  assert.equal((await auto.pay(o.id, ADMIN))?.status, 'sent');
  const first = world.broadcasts[0];
  await auto.recover();
  assert.equal(world.broadcasts.at(-1), first, 'досылаем тот же самый подписанный перевод, а не новый');
  assert.equal((await job(o.id)).status, 'sent');

  world.offset = 7 * 60_000;   // перевод истёк, seqno не сдвинулся
  await auto.recover();
  assert.equal((await job(o.id)).status, 'failed');
  assert.equal(world.seqno, 0, 'деньги не ушли');

  world.dropBroadcast = false;
  assert.equal((await auto.pay(o.id, ADMIN))?.status, 'sent');
  await auto.recover();
  assert.equal((await job(o.id)).status, 'confirmed');
  assert.equal(world.chain.length, 1, 'ровно один перевод за заказ');
});

test('seqno сдвинулся, а нашего перевода нет → unknown, автомат больше не платит', async () => {
  const { world, auto } = fakeWorld();
  const o = await order();
  await auto.onOrder(o.id);
  world.steal = true;
  await auto.pay(o.id, ADMIN);
  await auto.recover();
  assert.equal((await job(o.id)).status, 'sent', 'сначала ждём индексатор');
  world.offset = 6 * 60_000;
  await auto.recover();
  assert.equal((await job(o.id)).status, 'unknown');
  assert.ok(world.alerts.some((a) => a.includes('не подтверждён')));
  await assert.rejects(auto.pay(o.id, ADMIN), (e: AppError) => e.code === 'job_state');
  await assert.rejects(auto.retry(o.id), (e: AppError) => e.code === 'job_state');
  await assert.rejects(setOrderStatus(h.db, o.id, ADMIN, 'cancelled', 'x'), (e: AppError) => e.code === 'autopaid');
});

test('лимиты: мало TON на кошельке, дневной лимит, один перевод в полёте', async () => {
  const { world, auto } = fakeWorld();
  const a = await order();
  const b = await order();
  await auto.onOrder(a.id);
  await auto.onOrder(b.id);

  world.balance = 400_000_000n;   // 0,4 TON < 0,55 + газ + запас
  assert.equal((await auto.pay(a.id, ADMIN))?.status, 'failed');
  assert.ok(world.alerts.some((x) => x.includes('мало')));
  world.balance = 20n * TON;

  world.dropBroadcast = true;
  assert.equal((await auto.pay(a.id, ADMIN))?.status, 'sent');
  await assert.rejects(auto.pay(b.id, ADMIN), (e: AppError) => e.code === 'wallet_busy', 'пока перевод не подтверждён, второй не подписываем');
  world.dropBroadcast = false;
  await auto.recover();   // досылаем тот же перевод
  await auto.recover();   // видим его в истории
  assert.equal((await job(a.id)).status, 'confirmed');

  await saveAutoSettings(h.db, { ...defaultAutoSettings, maxOrderMilli: 600, maxDayMilli: 1000 });   // 1 TON в сутки, уже потрачено 0,55
  assert.equal((await auto.pay(b.id, ADMIN))?.status, 'failed');
  assert.match((await job(b.id)).error, /лимит/);
});

test('авто-режим: платит сам сразу после заказа; Premium выключен — не трогает', async () => {
  const { world, auto } = fakeWorld();
  await saveAutoSettings(h.db, { ...defaultAutoSettings, stars: 'auto', premium: 'off' });
  const s = await order('stars');
  await auto.onOrder(s.id);
  assert.equal((await job(s.id)).status, 'sent');
  await auto.recover();
  assert.equal((await orderRow(s.id)).status, 'done');
  assert.ok(world.updated.includes(s.id), 'покупатель получил уведомление');

  const p = await order('premium');
  await auto.onOrder(p.id);
  assert.equal(await job(p.id), undefined);
});

test('API админки: без ключей — выключено; настройки проверяются; покупателю закрыто', async () => {
  const admin = await h.login(ADMIN);
  const r = await admin('/admin/auto');
  assert.equal(r.body.enabled, false);
  assert.equal((await admin('/admin/auto/settings', 'PUT', { ...defaultAutoSettings, stars: 'turbo' })).status, 400);
  assert.equal((await admin('/admin/auto/settings', 'PUT', { ...defaultAutoSettings, maxOrderMilli: 5000, maxDayMilli: 1000 })).status, 400);
  assert.equal((await admin('/admin/auto/settings', 'PUT', { ...defaultAutoSettings, stars: 'auto' })).body.stars, 'auto');
  const buyer = await h.login('8899001');
  assert.equal((await buyer('/admin/auto')).status, 403);
  assert.equal((await buyer('/admin/auto/settings', 'PUT', defaultAutoSettings)).status, 403);
});
