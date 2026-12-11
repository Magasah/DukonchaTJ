import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, ADMIN } from './helpers.ts';
import { parseAlif, refreshRate } from '../server/rates.ts';

// Формат ответа Alif (как в тестах TAJSEL).
const SAMPLE = { localRates: [
  { name: 'RUB', buyValue: '0.0900', sellValue: '0.1050', nbtValue: '0.1104', walletBuyValue: '0.1101', walletSellValue: '0.1122',
    nonCashSellValue: '0.1122', moneyTransferTradeValue: '0.1122', visaSellValue: '0.1122', createdAt: '2026-10-17 00:00:01' },
  { name: 'USD', sellValue: '9.2600', walletSellValue: '9.2600' },
] };
const fake = (body: unknown, ok = true) => (async () => new Response(JSON.stringify(body), { status: ok ? 200 : 500 })) as unknown as typeof fetch;

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup(); });
after(async () => { await h.close(); });

test('Alif: берём курс продажи по карте (0,1122), а не наличный (0,1050)', () => {
  assert.equal(parseAlif(SAMPLE).sellMicro, 112_200);
  assert.throws(() => parseAlif({ localRates: [{ ...SAMPLE.localRates[0], walletSellValue: '12', nonCashSellValue: '12', moneyTransferTradeValue: '12', visaSellValue: '12' }] }));
  assert.throws(() => parseAlif({ localRates: [] }));
});

test('авто-курс: +1% запаса, цены пересчитываются; Alif упал — цены не трогаем', async () => {
  const user = await h.login('4001');
  const before = (await user('/shop')).body.products.find((p: { category_id: string; units: number }) => p.category_id === 'standoff2' && p.units === 1000).price;
  const r = await refreshRate(h.db, fake(SAMPLE));
  assert.equal(r.applied, 113_322, '0,1122 × 1,01 вверх');
  const admin = await h.login(ADMIN);
  assert.equal((await admin('/admin/rate')).body.rateMicro, 113_322);
  const after = (await user('/shop')).body.products.find((p: { category_id: string; units: number }) => p.category_id === 'standoff2' && p.units === 1000).price;
  assert.ok(after <= before, 'курс ниже прежнего → цена не выросла');
  const failed = await refreshRate(h.db, fake({}, false));
  assert.ok(failed.error);
  assert.equal((await admin('/admin/rate')).body.rateMicro, 113_322, 'при ошибке курс прежний');
  const crazy = await refreshRate(h.db, fake({ localRates: [{ ...SAMPLE.localRates[0], walletSellValue: '0.9', nonCashSellValue: '0.9', moneyTransferTradeValue: '0.9', visaSellValue: '0.9' }] }));
  assert.ok(crazy.error, 'подозрительный курс отклонён');
  await admin('/admin/rate', 'PUT', { mode: 'manual', safetyBps: 100 });
  assert.equal((await refreshRate(h.db, fake(SAMPLE))).applied, null, 'в ручном режиме не трогаем');
});
