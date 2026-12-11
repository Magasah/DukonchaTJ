import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { api, ApiError } from './api';
import { tg } from './telegram';

/* ---------- возврат в приложение ---------- */
const resumeListeners = new Set<() => void>();
function fireResume() { if (document.visibilityState === 'visible') resumeListeners.forEach((fn) => fn()); }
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
const cache = new Map<string, unknown>();

export function useQuery<T>(path: string | null, { poll = 0 }: { poll?: number } = {}) {
  const [data, setData] = useState<T | undefined>(() => (path ? cache.get(path) as T : undefined));
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const id = ++seq.current;
    setLoading(true);
    try {
      const value = await api<T>(path);
      if (id !== seq.current) return;
      cache.set(path, value); setData(value); setError(null);
    } catch (e) {
      if (id === seq.current) setError(e instanceof ApiError ? e : new ApiError(0, 'network'));
    } finally {
      if (id === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => { setData(path ? cache.get(path) as T : undefined); void load(); }, [load, path]);
  useOnResume(load);
  useEffect(() => {
    if (!poll) return;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, poll);
    return () => clearInterval(timer);
  }, [poll, load]);
  return { data, error, loading, reload: load, set: setData };
}

export const invalidate = (...paths: string[]) => paths.forEach((p) => cache.delete(p));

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
  if (replace) { history.replaceState(null, '', hash); window.dispatchEvent(new HashChangeEvent('hashchange')); }
  else location.hash = hash;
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
