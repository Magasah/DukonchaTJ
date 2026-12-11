/**
 * Цены. Всё в целых числах:
 *   рубли закупки — копейки, сомони — дирамы, проценты — базисные пункты (1% = 100 bps),
 *   курс — микро-сомони за 1 рубль (0.1250 TJS/RUB = 125000).
 * Каждое деление округляется ВВЕРХ, поэтому продажа никогда не уходит в минус.
 */
export type Kind = 'stars' | 'premium' | 'steam';
export type Pkg = [units: number, costKop: number];

export type Pricing = {
  version: number;
  rateMicro: number;        // сомони (в миллионных) за 1 рубль закупки
  buyFeeBps: number;        // комиссия при покупке у поставщика (Playerok и т.п.)
  bankFeeBps: number;       // комиссия банка на входящий перевод
  minProfit: number;        // минимальная чистая прибыль с заказа, дирамы
  roundTo: number;          // округление цены вверх, дирамы (100 = до 1 сомони)
  stars: { markupBps: number; packages: Pkg[]; min: number; max: number };
  premium: { markupBps: number; packages: Pkg[] };
  steam: { markupBps: number; supplierFeeBps: number; minRub: number; maxRub: number };
  support: string;          // username поддержки без @
};

// Закупочные цены Playerok (из прошлой версии проекта). Владелец меняет их в админке.
export const defaultPricing: Pricing = {
  version: 1,
  rateMicro: 113_800,   // курс TAJSEL; в авто-режиме заменяется курсом Alif
  buyFeeBps: 0,
  bankFeeBps: 0,
  minProfit: 100,
  roundTo: 100,         // до целого сомони, как в TAJSEL
  stars: { markupBps: 1000, min: 50, max: 100_000, packages: [[50, 9000], [100, 17000], [200, 33000], [300, 49100], [500, 79500], [1000, 160000]] },
  premium: { markupBps: 1000, packages: [[3, 132000], [6, 172000], [12, 305000]] },
  steam: { markupBps: 800, supplierFeeBps: 1000, minRub: 100, maxRub: 30_000 },
  support: '',
};

export type Quote = { kind: Kind; units: number; costKop: number; cost: number; bankFee: number; profit: number; price: number; version: number };

const ceilDiv = (a: bigint, b: bigint) => (a + b - 1n) / b;
const int = (value: unknown, min: number, max: number) => Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max;

/** Себестоимость в копейках или null, если такого товара нет. */
export function supplierCostKop(p: Pricing, kind: Kind, units: number): number | null {
  if (kind === 'premium') return p.premium.packages.find(([n]) => n === units)?.[1] ?? null;
  if (kind === 'steam') {
    if (!int(units, p.steam.minRub, p.steam.maxRub)) return null;
    return Number(ceilDiv(BigInt(units) * 100n * BigInt(10_000 + p.steam.supplierFeeBps), 10_000n));
  }
  if (!int(units, p.stars.min, p.stars.max)) return null;
  const sorted = [...p.stars.packages].sort((a, b) => a[0] - b[0]);
  const exact = sorted.find(([n]) => n === units);
  if (exact) return exact[1];
  // Цена за звезду берётся из ближайшего пакета не больше заказа (у меньших пакетов звезда дороже → без минуса).
  const base = [...sorted].reverse().find(([n]) => n <= units) ?? sorted[0];
  return Number(ceilDiv(BigInt(units) * BigInt(base[1]), BigInt(base[0])));
}

export function quote(p: Pricing, kind: Kind, units: number): Quote | null {
  const costKop = supplierCostKop(p, kind, units);
  if (costKop === null) return null;
  const markupBps = p[kind].markupBps;
  // копейки × (микро-сомони/рубль) / 1e6 = дирамы; плюс комиссия закупки
  const cost = ceilDiv(BigInt(costKop) * BigInt(p.rateMicro) * BigInt(10_000 + p.buyFeeBps), 1_000_000n * 10_000n);
  let margin = ceilDiv(cost * BigInt(markupBps), 10_000n);
  if (margin < BigInt(p.minProfit)) margin = BigInt(p.minProfit);
  // Цена такая, чтобы после комиссии банка осталось cost + margin.
  let price = ceilDiv((cost + margin) * 10_000n, BigInt(10_000 - p.bankFeeBps));
  price = ceilDiv(price, BigInt(p.roundTo)) * BigInt(p.roundTo);
  const bankFee = ceilDiv(price * BigInt(p.bankFeeBps), 10_000n);
  const profit = price - cost - bankFee;
  if (profit < BigInt(p.minProfit) || cost <= 0n) throw new Error('pricing invariant broken');
  return { kind, units, costKop, cost: Number(cost), bankFee: Number(bankFee), profit: Number(profit), price: Number(price), version: p.version };
}

/** Проверка настроек от админа. Возвращает чистый объект или null. */
export function validatePricing(input: unknown): Omit<Pricing, 'version'> | null {
  const v = input as Pricing;
  if (!v || typeof v !== 'object') return null;
  const packages = (list: unknown, maxUnits: number): Pkg[] | null => {
    if (!Array.isArray(list) || list.length < 1 || list.length > 20) return null;
    const out: Pkg[] = [];
    for (const item of list) {
      if (!Array.isArray(item) || !int(item[0], 1, maxUnits) || !int(item[1], 1, 100_000_000)) return null;
      if (out.some(([n]) => n === item[0])) return null;
      out.push([item[0], item[1]]);
    }
    return out.sort((a, b) => a[0] - b[0]);
  };
  const starsPkgs = packages(v.stars?.packages, 1_000_000);
  const premiumPkgs = packages(v.premium?.packages, 24);
  const ok = int(v.rateMicro, 1, 100_000_000) && int(v.buyFeeBps, 0, 5000) && int(v.bankFeeBps, 0, 5000) &&
    int(v.minProfit, 0, 10_000_000) && int(v.roundTo, 1, 10_000) &&
    int(v.stars?.markupBps, 0, 50_000) && int(v.stars?.min, 1, 1_000_000) && int(v.stars?.max, 1, 10_000_000) && v.stars.min <= v.stars.max &&
    int(v.premium?.markupBps, 0, 50_000) &&
    int(v.steam?.markupBps, 0, 50_000) && int(v.steam?.supplierFeeBps, 0, 10_000) && int(v.steam?.minRub, 1, 1_000_000) && int(v.steam?.maxRub, 1, 1_000_000) && v.steam.minRub <= v.steam.maxRub &&
    typeof v.support === 'string' && /^@?([A-Za-z][A-Za-z0-9_]{4,31})?$/.test(v.support) && starsPkgs && premiumPkgs;
  if (!ok) return null;
  return {
    rateMicro: v.rateMicro, buyFeeBps: v.buyFeeBps, bankFeeBps: v.bankFeeBps, minProfit: v.minProfit, roundTo: v.roundTo,
    stars: { markupBps: v.stars.markupBps, min: v.stars.min, max: v.stars.max, packages: starsPkgs! },
    premium: { markupBps: v.premium.markupBps, packages: premiumPkgs! },
    steam: { markupBps: v.steam.markupBps, supplierFeeBps: v.steam.supplierFeeBps, minRub: v.steam.minRub, maxRub: v.steam.maxRub },
    support: v.support.replace(/^@/, ''),
  };
}

/** Публичная витрина цен: только итоговые цены, без себестоимости. */
export function catalog(p: Pricing) {
  const priced = (kind: Kind, units: number) => ({ units, price: quote(p, kind, units)!.price });
  return {
    version: p.version,
    stars: { min: p.stars.min, max: p.stars.max, packages: p.stars.packages.map(([n]) => priced('stars', n)) },
    premium: { packages: p.premium.packages.map(([n]) => priced('premium', n)) },
    steam: { minRub: p.steam.minRub, maxRub: p.steam.maxRub, presets: [500, 1000, 2500, 5000].filter((n) => n >= p.steam.minRub && n <= p.steam.maxRub).map((n) => priced('steam', n)) },
    support: p.support,
  };
}

/* ---------- товары каталога (CPM2, голда, Robux, TikTok, NFT…) ---------- */
export type ProductCost = { cost_kop: number | null; cost_dirams: number | null; markup_bps: number | null; price_fixed: number | null };
export type ProductPrice = { cost: number; price: number; floor: number; bankFee: number; profit: number; fixedTooLow: boolean };

/** Цена из себестоимости (дирамы) и наценки: та же формула, что у Stars/Steam, всё вверх. */
function priceFor(p: Pricing, cost: bigint, markupBps: number): bigint {
  let margin = ceilDiv(cost * BigInt(markupBps), 10_000n);
  if (margin < BigInt(p.minProfit)) margin = BigInt(p.minProfit);
  const price = ceilDiv((cost + margin) * 10_000n, BigInt(10_000 - p.bankFeeBps));
  return ceilDiv(price, BigInt(p.roundTo)) * BigInt(p.roundTo);
}

/**
 * Цена товара. Без закупки — null (товар нельзя продавать).
 * Своя цена админа используется, только если она не ниже минимальной (закупка + комиссии + мин. прибыль).
 */
export function productPrice(p: Pricing, item: ProductCost, categoryMarkupBps: number): ProductPrice | null {
  const cost = item.cost_dirams !== null ? BigInt(item.cost_dirams)
    : item.cost_kop !== null ? ceilDiv(BigInt(item.cost_kop) * BigInt(p.rateMicro) * BigInt(10_000 + p.buyFeeBps), 1_000_000n * 10_000n)
    : null;
  if (cost === null || cost <= 0n) return null;
  const floor = priceFor(p, cost, 0);
  const auto = priceFor(p, cost, item.markup_bps ?? categoryMarkupBps);
  const fixedTooLow = item.price_fixed !== null && BigInt(item.price_fixed) < floor;
  const price = item.price_fixed !== null ? (fixedTooLow ? floor : BigInt(item.price_fixed)) : auto;
  const bankFee = ceilDiv(price * BigInt(p.bankFeeBps), 10_000n);
  const profit = price - cost - bankFee;
  if (profit < BigInt(p.minProfit)) throw new Error('pricing invariant broken');
  return { cost: Number(cost), price: Number(price), floor: Number(floor), bankFee: Number(bankFee), profit: Number(profit), fixedTooLow };
}
