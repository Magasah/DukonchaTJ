/**
 * Курс RUB→TJS из Alif (https://alif.tj/api/rates) — тот, по которому мы реально покупаем рубли.
 * Берём сторону продажи (самое большое значение среди карты/кошелька/перевода) и добавляем запас.
 * Если Alif не ответил — цены не трогаем, остаётся последний курс.
 */
import type { Db } from './db.ts';
import { tx } from './db.ts';
import { AppError, getPricing } from './store.ts';

export type RateSettings = { mode: 'auto' | 'manual'; safetyBps: number; last: { sellMicro: number; fetchedAt: string; applied: number } | null };
export const ALIF_URL = 'https://alif.tj/api/rates';
const SELL_FIELDS = ['walletSellValue', 'nonCashSellValue', 'moneyTransferTradeValue', 'visaSellValue'];

/** «0.1122» → 112200 (микро-сомони за рубль). Целые числа, без float-погрешностей. */
function micro(value: unknown): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,8}))?$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const v = Number(m[1]) * 1_000_000 + Number(((m[2] ?? '') + '000000').slice(0, 6));
  return v > 0 ? v : null;
}

export function parseAlif(payload: unknown): { sellMicro: number; date: string } {
  const rows = (payload as { localRates?: unknown[] })?.localRates;
  const rub = Array.isArray(rows) ? rows.find((r) => String((r as { name?: string })?.name ?? '').toUpperCase() === 'RUB') as Record<string, unknown> | undefined : undefined;
  if (!rub) throw new Error('no RUB in Alif rates');
  const values = SELL_FIELDS.map((f) => micro(rub[f])).filter((v): v is number => v !== null);
  if (!values.length) throw new Error('no RUB sell rate');
  const sell = Math.max(...values);                       // самое дорогое = безопасно
  if (sell < 30_000 || sell > 500_000) throw new Error('suspicious RUB rate ' + sell);
  return { sellMicro: sell, date: String(rub.createdAt ?? '').slice(0, 19) };
}

export async function fetchAlif(fetcher: typeof fetch = fetch) {
  const res = await fetcher(ALIF_URL, { headers: { 'User-Agent': 'Mozilla/5.0 Dukoncha', Accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error('Alif HTTP ' + res.status);
  return parseAlif(await res.json());
}

export async function getRateSettings(db: Db): Promise<RateSettings> {
  const row = (await db.query("SELECT value FROM settings WHERE key='rate'")).rows[0];
  return { mode: 'auto', safetyBps: 100, last: null, ...(row?.value ?? {}) };
}

export async function saveRateSettings(db: Db, input: unknown): Promise<RateSettings> {
  const v = input as RateSettings;
  if (!v || !['auto', 'manual'].includes(v.mode) || !Number.isSafeInteger(v.safetyBps) || v.safetyBps < 0 || v.safetyBps > 2000) throw new AppError(400, 'invalid');
  const current = await getRateSettings(db);
  const value = { ...current, mode: v.mode, safetyBps: v.safetyBps };
  await db.query("INSERT INTO settings (key, value) VALUES ('rate', $1) ON CONFLICT (key) DO UPDATE SET value=$1, updated_at=now()", [value]);
  return value;
}

/**
 * Обновить курс. Возвращает применённый курс или null (ничего не меняли).
 * Курс для цен = курс продажи Alif × (1 + запас), округление вверх.
 */
export async function refreshRate(db: Db, fetcher: typeof fetch = fetch, force = false): Promise<{ applied: number | null; sellMicro?: number; error?: string }> {
  const settings = await getRateSettings(db);
  if (settings.mode !== 'auto' && !force) return { applied: null };
  let sell: number;
  try { sell = (await fetchAlif(fetcher)).sellMicro; } catch (error) { return { applied: null, error: (error as Error).message }; }
  const applied = Math.ceil(sell * (10_000 + settings.safetyBps) / 10_000);
  await tx(db, async (client) => {
    await client.query("SELECT 1 FROM settings WHERE key='rate' FOR UPDATE");
    const last = { sellMicro: sell, fetchedAt: new Date().toISOString(), applied };
    await client.query("UPDATE settings SET value = value || $1::jsonb, updated_at=now() WHERE key='rate'", [JSON.stringify({ last })]);
    if (settings.mode !== 'auto') return;
    const pricing = await getPricing(client);
    if (pricing.rateMicro === applied) return;
    const { version: _v, ...value } = { ...pricing, rateMicro: applied };
    await client.query(`INSERT INTO settings (key, value, version) VALUES ('pricing', $1, 2)
      ON CONFLICT (key) DO UPDATE SET value=$1, version=settings.version+1, updated_at=now()`, [value]);
  });
  return { applied: settings.mode === 'auto' ? applied : null, sellMicro: sell };
}

/** Раз в час. Первый запуск через 5 секунд после старта. */
export function startRateTimer(db: Db) {
  const run = () => refreshRate(db).then((r) => { if (r.error) console.warn('rate: Alif недоступен, цены не меняем —', r.error); else if (r.applied) console.log('rate: 1 RUB =', r.applied / 1e6, 'TJS'); }).catch((e) => console.error('rate failed', e.message));
  const first = setTimeout(run, 5000);
  const timer = setInterval(run, 60 * 60_000);
  first.unref(); timer.unref();
}
