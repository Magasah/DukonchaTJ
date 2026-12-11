import { StrictMode, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/components.css';
import { dictionaries, type Lang } from './i18n';
import { api } from './lib/api';
import { go, useKeyboardFlag, useOnResume, useRoute } from './lib/hooks';
import { initTelegram, paintChrome, tg } from './lib/telegram';
import { AppContext, ErrorState, Skeleton, TabBar, useToastState, type Me } from './ui';
import { Admin } from './screens/Admin';
import { Buy } from './screens/Buy';
import { Home } from './screens/Home';
import { OrderDetail, Orders } from './screens/Orders';
import { Profile, type ThemeMode } from './screens/Profile';
import { TopUp, Wallet } from './screens/Wallet';

initTelegram();

const readLocal = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
const writeLocal = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* приватный режим */ } };

function useTheme() {
  const [mode, setMode] = useState<ThemeMode>(() => (readLocal('dk-theme') as ThemeMode) || 'system');
  const system = () => tg?.colorScheme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const [sys, setSys] = useState<'light' | 'dark'>(system);
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSys(system());
    media.addEventListener('change', update);
    tg?.onEvent('themeChanged', update);
    return () => { media.removeEventListener('change', update); tg?.offEvent('themeChanged', update); };
  }, []);
  const applied = mode === 'system' ? sys : mode;
  useEffect(() => { document.documentElement.dataset.theme = applied; paintChrome(applied); }, [applied]);
  return { mode, set: (m: ThemeMode) => { writeLocal('dk-theme', m === 'system' ? '' : m); setMode(m); } };
}

const tabs = new Set(['', 'orders', 'wallet', 'profile']);

function App() {
  const route = useRoute();
  const theme = useTheme();
  const toast = useToastState();
  useKeyboardFlag();
  const [lang, setLangState] = useState<Lang>(() => (readLocal('dk-lang') as Lang) || 'ru');
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState<unknown>(null);
  const t = dictionaries[lang];

  const reloadMe = useCallback(() => {
    api<Me>('/me').then((value) => { setMe(value); setError(null); }).catch((e) => setError(e));
  }, []);
  useEffect(reloadMe, [reloadMe]);
  useOnResume(reloadMe);
  useEffect(() => { document.documentElement.lang = lang === 'tj' ? 'tg' : 'ru'; }, [lang]);
  const setLang = (value: Lang) => { setLangState(value); writeLocal('dk-lang', value); void api('/me', { method: 'PATCH', body: { lang: value } }).catch(() => {}); };

  // Нативная кнопка «Назад» Telegram на внутренних экранах.
  const [first = '', second] = route.parts;
  const isTab = tabs.has(first) && !second;
  const backTo = first === 'order' ? 'orders' : first === 'admin' ? 'profile' : first === 'wallet' ? 'wallet' : '';
  useEffect(() => {
    if (!tg?.isVersionAtLeast('6.1')) return;
    const back = () => go(backTo, true);
    if (isTab) tg.BackButton.hide(); else { tg.BackButton.show(); tg.BackButton.onClick(back); }
    return () => tg!.BackButton.offClick(back);
  }, [isTab, backTo]);
  useEffect(() => { window.scrollTo(0, 0); }, [first, second]);

  const ctx = useMemo(() => me && { t, lang, me, reloadMe, toast: toast.show }, [t, lang, me, reloadMe, toast.show]);
  if (!ctx) {
    const fallback = { t, lang, me: {} as Me, reloadMe, toast: toast.show };
    return <AppContext.Provider value={fallback}><main className="screen no-tabs">
      {error ? <ErrorState error={error} retry={reloadMe} /> : <><Skeleton height={44} /><Skeleton height={96} /><Skeleton height={140} /></>}
    </main></AppContext.Provider>;
  }

  let screen;
  switch (first) {
    case 'stars': case 'premium': case 'steam': screen = <Buy key={first} kind={first} />; break;
    case 'orders': screen = <Orders />; break;
    case 'order': screen = <OrderDetail key={second} id={Number(second) || 0} />; break;
    case 'wallet': screen = second === 'topup' ? <TopUp /> : <Wallet />; break;
    case 'profile': screen = <Profile theme={theme.mode} setTheme={theme.set} setLang={setLang} />; break;
    case 'admin': screen = <Admin tab={(['receipts', 'orders', 'prices', 'methods'].includes(second ?? '') ? second : 'receipts') as 'receipts'} />; break;
    default: screen = <Home />;
  }
  return <AppContext.Provider value={ctx}>
    <div className="app">
      {screen}
      {isTab && <TabBar active={first} />}
      {toast.node}
    </div>
  </AppContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
