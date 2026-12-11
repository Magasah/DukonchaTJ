import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultPricing, quote, validatePricing, type Pricing } from '../server/pricing.ts';

test('цена всегда покрывает закупку, комиссии и минимальную прибыль', () => {
  let checked = 0;
  for (let i = 0; i < 400; i++) {
    const p: Pricing = {
      ...defaultPricing,
      rateMicro: 90_000 + Math.floor(Math.random() * 80_000),
      buyFeeBps: Math.floor(Math.random() * 800),
      bankFeeBps: Math.floor(Math.random() * 500),
      minProfit: Math.floor(Math.random() * 500),
      roundTo: [1, 10, 50, 100][i % 4],
    };
    for (const [kind, units] of [['stars', 50], ['stars', 77], ['stars', 1000], ['stars', 12345], ['premium', 3], ['premium', 12], ['steam', 100], ['steam', 2999]] as const) {
      const q = quote(p, kind, units)!;
      const bankFee = Math.ceil(q.price * p.bankFeeBps / 10_000);
      const exactCost = q.costKop / 100 * p.rateMicro / 1e6 * (1 + p.buyFeeBps / 10_000) * 100;
      assert.ok(q.cost >= exactCost - 1e-6, 'себестоимость округлена вверх');
      assert.ok(q.price - bankFee - q.cost >= p.minProfit, `${kind} ${units}: прибыль не ниже минимальной`);
      assert.equal(q.price % p.roundTo, 0);
      checked++;
    }
  }
  assert.equal(checked, 3200);
});

test('звёзды вне пакета считаются по цене меньшего пакета (дороже за штуку)', () => {
  const p = { ...defaultPricing, minProfit: 0, roundTo: 1, stars: { ...defaultPricing.stars, markupBps: 0 } };
  const at150 = quote(p, 'stars', 150)!;
  assert.equal(at150.costKop, 25500); // 150 × 170₽/100
  assert.equal(quote(p, 'stars', 49), null);
  assert.equal(quote(p, 'premium', 4), null);
  assert.equal(quote(p, 'steam', 99), null);
});

test('валидация настроек отсекает мусор', () => {
  assert.ok(validatePricing(defaultPricing));
  assert.equal(validatePricing({ ...defaultPricing, bankFeeBps: 10_000 }), null);
  assert.equal(validatePricing({ ...defaultPricing, rateMicro: 0.5 }), null);
  assert.equal(validatePricing({ ...defaultPricing, stars: { ...defaultPricing.stars, packages: [[50, 1], [50, 2]] } }), null);
});
