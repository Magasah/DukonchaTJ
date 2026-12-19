/**
 * Защита от перегрузки (DoS) на уровне приложения. Сетевые атаки (L3/L4, миллионы пакетов) отсекает Cloudflare
 * перед сервером — см. deploy/README.md. Здесь — то, что видит только приложение:
 *  - сброс нагрузки: если Node.js захлебнулся (задержка цикла событий или слишком много запросов одновременно),
 *    новые запросы сразу получают 503 «занято, повторите» вместо того, чтобы копиться и уронить сервер;
 *  - очередь для тяжёлой работы (картинки): не больше N одновременно, лишнее — 503;
 *  - маленький кэш в памяти для частых одинаковых ответов.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { NextFunction, Request, Response } from 'express';
import { AppError } from './store.ts';

export type LoadShedder = { middleware(req: Request, res: Response, next: NextFunction): void; stats(): { inFlight: number; lagMs: number; shed: number } };

export function loadShedder(maxInFlight = 300, maxLagMs = 250, minBusy = 25): LoadShedder {
  const histogram = monitorEventLoopDelay({ resolution: 20 });
  histogram.enable();
  let lagMs = 0, slowSeconds = 0, inFlight = 0, shed = 0;
  // Раз в секунду: p99 задержки цикла событий за последнюю секунду; считаем, сколько секунд подряд сервер «тормозит».
  setInterval(() => {
    lagMs = histogram.percentile(99) / 1e6; histogram.reset();
    slowSeconds = lagMs > maxLagMs ? slowSeconds + 1 : 0;
  }, 1000).unref();
  return {
    middleware(req, res, next) {
      // По задержке отказываем, только когда сервер правда завален: тормозит 2+ секунды подряд И запросов много.
      // Одна пауза (сборщик мусора, первый запуск кода) при 2–3 запросах — не перегрузка: отказ только мешал бы людям.
      const overloaded = slowSeconds >= 2 && inFlight >= minBusy;
      if (inFlight >= maxInFlight || overloaded) {
        shed++;
        res.set('Retry-After', '2').status(503).json({ error: 'busy' });
        return;
      }
      inFlight++;
      let done = false;
      const finish = () => { if (!done) { done = true; inFlight--; } };
      res.on('finish', finish);
      res.on('close', finish);
      next();
    },
    stats: () => ({ inFlight, lagMs: Math.round(lagMs), shed }),
  };
}

/** Не больше `max` задач одновременно, в очереди — не больше `queue`; остальным 503. */
export function semaphore(max: number, queue: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async function run<T>(work: () => Promise<T>): Promise<T> {
    if (running >= max) {
      if (waiting.length >= queue) throw new AppError(503, 'busy');
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    running++;
    try { return await work(); }
    finally { running--; waiting.shift()?.(); }
  };
}

/** Кэш с ограничением по числу записей и байтам (вытесняет самые старые). */
export function lruCache<V>(maxItems: number, maxBytes: number, size: (v: V) => number = () => 1) {
  const map = new Map<string, { v: V; bytes: number; until: number }>();
  let bytes = 0;
  return {
    get(key: string): V | undefined {
      const hit = map.get(key);
      if (!hit) return undefined;
      if (hit.until < Date.now()) { map.delete(key); bytes -= hit.bytes; return undefined; }
      map.delete(key); map.set(key, hit);   // свежий — в конец
      return hit.v;
    },
    set(key: string, v: V, ttlMs: number) {
      const b = size(v);
      if (b > maxBytes / 4) return;          // слишком большое не кэшируем
      const old = map.get(key);
      if (old) { bytes -= old.bytes; map.delete(key); }
      map.set(key, { v, bytes: b, until: Date.now() + ttlMs });
      bytes += b;
      while (map.size > maxItems || bytes > maxBytes) {
        const [k, e] = map.entries().next().value!;
        map.delete(k); bytes -= e.bytes;
      }
    },
    clear() { map.clear(); bytes = 0; },
  };
}
