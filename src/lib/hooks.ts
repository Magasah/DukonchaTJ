import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { tg } from './telegram';

/* ---------- возврат в приложение ---------- */
const resumeListeners = new Set<() => void>();
// focus, visibilitychange и pageshow приходят пачкой — обновляем данные один раз, а не три.
let lastResume = 0;
function fireResume() {
  if (document.visibilityState !== 'visible' || Date.now() - lastResume < 1500) return;
  lastResume = Date.now();
  resumeListeners.forEach((fn) => fn());
}
document.addEventListener('visibilitychange', fireResume);
window.addEventListener('focus', fireResume);
window.addEventListener('pageshow', fireResume);
tg?.onEvent('activated', fireResume);   // Telegram 8.0+: Mini App снова на экране

/** Вызывается, когда человек вернулся (из банка, из галереи, после сворачивания). */
export function useOnResume(fn: () => void) {
  const ref = useRef(fn); ref.current = fn;
  useEffect(() => { const run = () => ref.current(); resumeListeners.add(run); return () => { resumeListeners.delete(run); }; }, []);
}

/* ---------- загрузка данных ---------- */
// Кэш в памяти + общие запросы: два экрана просят /shop одновременно — уходит один запрос.
// Публичные данные (витрина, отзывы) ещё и в localStorage: при следующем открытии главная рисуется сразу, свежие данные догружаются.
const cache = new Map<string, { value: unknown; at: number }>();
const inflight = new Map<string, Promise<unknown>>();
const PERSIST = /^\/(shop|catalog|reviews)$/;
const STORE = 'dk-cache:v1:';
const FRESH_MS = 10_000;   // моложе — повторно при открытии экрана не грузим
function cached<T>(path: string): T | undefined {
  const hit = cache.get(path);
  if (hit) return hit.value as T;
  if (!PERSIST.test(path)) return undefined;
  try {
    const raw = localStorage.getItem(STORE + path);
    if (!raw) return undefined;
    const value = JSON.parse(raw) as T;
    cache.set(path, { value, at: 0 });   // at=0 — устаревшее, обновим в фоне
    return value;
  } catch { return undefined; }
}
function fetchShared<T>(path: string): Promise<T> {
  let p = inflight.get(path) as Promise<T> | undefined;
  if (!p) {
    p = api<T>(path).then((value) => {
      cache.set(path, { value, at: Date.now() });
      if (PERSIST.test(path)) { try { localStorage.setItem(STORE + path, JSON.stringify(value)); } catch { /* нет места */ } }
      return value;
    }).finally(() => inflight.delete(path));
    inflight.set(path, p);
  }
  return p;
}

export function useQuery<T>(path: string | null, { poll = 0 }: { poll?: number } = {}) {
  const [data, setData] = useState<T | undefined>(() => (path ? cached<T>(path) : undefined));
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const id = ++seq.current;
    setLoading(true);
    try {
      const value = await fetchShared<T>(path);
      if (id !== seq.current) return;
      setData(value); setError(null);
    } catch (e) {
      if (id === seq.current) setError(e instanceof ApiError ? e : new ApiError(0, 'network'));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    setData(path ? cached<T>(path) : undefined);
    const hit = path ? cache.get(path) : undefined;
    if (!hit || Date.now() - hit.at > FRESH_MS) void load();
  }, [load, path]);
  useOnResume(load);
  useEffect(() => {
    if (!poll) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, poll);
    return () => clearInterval(timer);
  }, [poll, load]);
  const set = useCallback((value: T) => { if (path) cache.set(path, { value, at: Date.now() }); setData(value); }, [path]);
  return { data, error, loading, reload: load, set };
}

export const invalidate = (...paths: string[]) => paths.forEach((p) => { cache.delete(p); try { localStorage.removeItem(STORE + p); } catch { /* */ } });

/* ---------- состояние формы, которое переживает сворачивание и перезагрузку WebView ---------- */
export function useStored<T>(key: string, initial: T): [T, (v: T | ((p: T) => T)) => void] {
  const [value, setValue] = useState<T>(() => {
    try { const raw = sessionStorage.getItem('dk:' + key); return raw ? JSON.parse(raw) as T : initial; } catch { return initial; }
  });
  const set = useCallback((next: T | ((p: T) => T)) => {
    setValue((prev) => {
      const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      try { sessionStorage.setItem('dk:' + key, JSON.stringify(v)); } catch { /* нет места */ }
      return v;
    });
  }, [key]);
  return [value, set];
}

/* ---------- маршрут ---------- */
const subscribe = (fn: () => void) => { window.addEventListener('hashchange', fn); return () => window.removeEventListener('hashchange', fn); };
const read = () => location.hash.replace(/^#\/?/, '');
export function useRoute() {
  const route = useSyncExternalStore(subscribe, read);
  const [path, query = ''] = route.split('?');
  const parts = path.split('/').filter(Boolean);
  return { parts, params: new URLSearchParams(query) };
}
export function go(to: string, replace = false) {
  const hash = '#/' + to.replace(/^\/+/, '');
  if (replace) { history.replaceState({ dk: depth() }, '', hash); window.dispatchEvent(new HashChangeEvent('hashchange')); }
  else location.hash = hash;
}

/* ---------- «Назад» по настоящей истории ----------
 * Каждая запись истории внутри приложения помечается глубиной { dk: N }. Переход по ссылке → N+1, замена → та же N.
 * «Назад» (кнопка Telegram, жест Android, ссылка вне Telegram): если в приложении есть куда вернуться — history.back(),
 * то есть ровно на экран, откуда пришли (каталог, категория, товар). Если открыли сразу по ссылке — на запасной экран.
 * Позиция прокрутки каждого экрана запоминается и возвращается при «Назад».
 */
const depth = (): number => (history.state && typeof history.state.dk === 'number' ? history.state.dk : 0);
let lastDepth = 0;
let wentBack = false;
const scrolls = new Map<string, number>();
if (typeof window !== 'undefined') {
  if (!history.state || typeof history.state.dk !== 'number') history.replaceState({ dk: 0 }, '', location.href);
  lastDepth = depth();
  window.addEventListener('hashchange', () => {
    // Новая запись (ссылка, location.hash) приходит без состояния — даём ей следующую глубину.
    if (!history.state || typeof history.state.dk !== 'number') history.replaceState({ dk: lastDepth + 1 }, '', location.href);
    const d = depth();
    wentBack = d < lastDepth;
    lastDepth = d;
  }, true);   // capture: раньше, чем экраны прочитают маршрут
  let raf = 0;
  window.addEventListener('scroll', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => scrolls.set(location.hash, window.scrollY));
  }, { passive: true });
}
/** Вернуться на предыдущий экран приложения или, если его нет, на запасной. */
export function navBack(fallback: string) {
  if (depth() > 0) history.back();
  else go(fallback, true);
}
/** После смены экрана: при «Назад» — прежняя прокрутка (дожидаемся, пока экран дорисуется), иначе — наверх. */
export function restoreScroll() {
  const y = wentBack ? scrolls.get(location.hash) ?? 0 : 0;
  wentBack = false;
  if (!y) { window.scrollTo(0, 0); return; }
  let tries = 0;
  const step = () => {
    window.scrollTo(0, y);
    if (Math.abs(window.scrollY - y) > 2 && ++tries < 20) requestAnimationFrame(step);   // данные из кеша могут прийти кадром позже
  };
  requestAnimationFrame(step);
}

/* ---------- клавиатура: прячем таббар, когда открыта ---------- */
export function useKeyboardFlag() {
  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const el = document.activeElement;
      const editing = !!el && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea');
      root.toggleAttribute('data-keyboard', editing);
    };
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', () => setTimeout(update, 50));
    return () => document.removeEventListener('focusin', update);
  }, []);
}
