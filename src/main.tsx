import { StrictMode, Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/components.css';
import { dictionaries, type Lang } from './i18n';
import { api } from './lib/api';
import { navBack, restoreScroll, useKeyboardFlag, useOnResume, useRoute } from './lib/hooks';
import { haptic, initTelegram, normalizeLaunchUrl, paintChrome, tg } from './lib/telegram';
import { AppContext, Button, ErrorState, Icon, Skeleton, TabBar, useToastState, type AppConfig, type Banner, type Me } from './ui';
import { SeasonEffects } from './ui/Decor';
import { CatalogScreen, CategoryScreen, ProductScreen } from './screens/Catalog';
import { LegalScreen, ReviewSheet, ReviewsScreen, TermsGate } from './screens/Trust';
import { Splash, SubscribeGate } from './screens/Brand';
// Админка грузится отдельным файлом только у админа: покупатель не скачивает её код.
const Admin = lazy(() => import('./screens/Admin').then((m) => ({ default: m.Admin })));
import { Home } from './screens/Home';
import type { ThemeMode } from './screens/Profile';

// Экраны кроме главной и каталога грузятся отдельно — первый запуск быстрее. После загрузки главной они подгружаются в фоне.
const screens = {
  buy: () => import('./screens/Buy'), orders: () => import('./screens/Orders'), wallet: () => import('./screens/Wallet'),
  profile: () => import('./screens/Profile'), support: () => import('./screens/Support'), coins: () => import('./screens/Coins'),
};
const Buy = lazy(() => screens.buy().then((m) => ({ default: m.Buy })));
const Orders = lazy(() => screens.orders().then((m) => ({ default: m.Orders })));
const OrderDetail = lazy(() => screens.orders().then((m) => ({ default: m.OrderDetail })));
const Wallet = lazy(() => screens.wallet().then((m) => ({ default: m.Wallet })));
const TopUp = lazy(() => screens.wallet().then((m) => ({ default: m.TopUp })));
const Profile = lazy(() => screens.profile().then((m) => ({ default: m.Profile })));
const Support = lazy(() => screens.support().then((m) => ({ default: m.Support })));
const CoinsScreen = lazy(() => screens.coins().then((m) => ({ default: m.CoinsScreen })));
const LeadersScreen = lazy(() => screens.coins().then((m) => ({ default: m.LeadersScreen })));
const GiveawaysScreen = lazy(() => screens.coins().then((m) => ({ default: m.GiveawaysScreen })));
const GiveawayScreen = lazy(() => screens.coins().then((m) => ({ default: m.GiveawayScreen })));
const prefetch = () => Object.values(screens).forEach((load) => void load().catch(() => {}));
if ('requestIdleCallback' in window) requestIdleCallback(prefetch, { timeout: 4000 }); else setTimeout(prefetch, 2500);

normalizeLaunchUrl();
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
  // Язык: сохранённый на телефоне → из Telegram; после входа — тот, что выбран в боте (сервер главный).
  const [lang, setLangState] = useState<Lang>(() => {
    const saved = readLocal('dk-lang') as Lang;
    if (saved === 'ru' || saved === 'tj' || saved === 'en') return saved;
    const code = (tg?.initDataUnsafe?.user as { language_code?: string } | undefined)?.language_code ?? navigator.language ?? '';
    return code.startsWith('tg') ? 'tj' : /^(ru|uk|be|kk|uz)/.test(code) || !code ? 'ru' : 'en';
  });
  const [me, setMe] = useState<Me | null>(null);
  const [reviewDone, setReviewDone] = useState<Set<number>>(() => new Set());
  // Оформление и баннеры грузим без входа — первый экран сразу в стиле сезона.
  const [config, setConfig] = useState<(AppConfig & { banners: Banner[] }) | null>(null);
  const [decor, setDecorState] = useState(() => readLocal('dk-decor') !== 'off');
  const setDecor = (v: boolean) => { writeLocal('dk-decor', v ? 'on' : 'off'); setDecorState(v); };
  const loadConfig = useCallback(() => { fetch('/api/config').then((r) => r.json()).then(setConfig).catch(() => {}); }, []);
  useEffect(loadConfig, [loadConfig]);
  useOnResume(loadConfig);
  const [error, setError] = useState<unknown>(null);
  const t = dictionaries[lang];

  const reloadMe = useCallback(() => {
    api<Me>('/me').then((value) => {
      setMe(value); setError(null);
      if (value.user.lang_chosen && value.user.lang !== readLocal('dk-lang')) { setLangState(value.user.lang); writeLocal('dk-lang', value.user.lang); }
    }).catch((e) => setError(e));
  }, []);
  useEffect(reloadMe, [reloadMe]);
  useOnResume(reloadMe);
  // Пока приложение открыто — раз в 30 с обновляем баланс и статусы (одобрили чек, выполнили заказ, ответила поддержка).
  useEffect(() => {
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reloadMe(); }, 30_000);
    return () => clearInterval(timer);
  }, [reloadMe]);
  useEffect(() => { document.documentElement.lang = lang === 'tj' ? 'tg' : lang; }, [lang]);
  const setLang = (value: Lang) => { setLangState(value); writeLocal('dk-lang', value); void api('/me', { method: 'PATCH', body: { lang: value } }).catch(() => {}); };

  // Нативная кнопка «Назад» Telegram на внутренних экранах.
  const [first = '', second] = route.parts;
  const isTab = tabs.has(first) && !second;
  const backTo = first === 'order' ? 'orders' : first === 'wallet' ? 'wallet' : first === 'giveaway' ? 'giveaways' : first === 'giveaways' || first === 'leaders' ? 'coins'
    : first === 'admin' ? (!second ? 'profile' : second === 'chat' ? 'admin/chats' : second === 'user' ? 'admin/users' : second === 'category' ? 'admin/catalog'
      : second === 'product' ? 'admin/category/' + (route.params.get('cat') ?? '') : 'admin') : first === 'c' ? 'catalog' : '';
  useEffect(() => {
    if (!tg?.isVersionAtLeast('6.1')) return;
    const back = () => { haptic.tap(); navBack(backTo); };
    if (isTab) tg.BackButton.hide(); else { tg.BackButton.show(); tg.BackButton.onClick(back); }
    return () => tg!.BackButton.offClick(back);
  }, [isTab, backTo]);
  useEffect(() => { restoreScroll(); }, [route.parts.join('/')]);   // eslint-disable-line react-hooks/exhaustive-deps

  const season = me?.app.season ?? config?.season ?? 'default';
  useEffect(() => { document.documentElement.dataset.season = season; }, [season]);
  const effects = (me?.app.effects ?? config?.effects ?? false) && decor;
  const banners = config?.banners ?? [];
  const ctx = useMemo(() => me && { t, lang, me, banners, reloadMe, toast: toast.show }, [t, lang, me, banners, reloadMe, toast.show]);
  if (!ctx) {
    const fallback = { t, lang, me: {} as Me, banners, reloadMe, toast: toast.show };
    return <AppContext.Provider value={fallback}><main className="screen no-tabs">
      {error ? <ErrorState error={error} retry={reloadMe} /> : <><Skeleton height={44} /><Skeleton height={96} /><Skeleton height={140} /></>}
    </main></AppContext.Provider>;
  }

  // Обслуживание и блокировка: покупатель видит понятный экран, поддержка остаётся доступной.
  const closed = !me!.isAdmin && (me!.app.maintenance || me!.user.blocked) && first !== 'support';
  if (closed) {
    const blocked = me!.user.blocked;
    return <AppContext.Provider value={ctx}><div className="app">
      <main className="screen no-tabs"><div className="full-center">
        <span className={'hero-tile ' + (blocked ? 'steam' : 'star')}><Icon name={blocked ? 'shield' : 'settings'} /></span>
        <h1 className="t-title">{blocked ? t.blockedTitle : t.maintenanceTitle}</h1>
        <p className="t-sub" style={{ margin: 0 }}>{blocked ? t.blockedText : me!.app.maintenanceText || t.maintenanceText}</p>
        <Button variant="secondary" href="#/support" icon={<Icon name="support" />}>{t.supportTitle}</Button>
      </div></main>
      {effects && <SeasonEffects season={season} />}
      {toast.node}
    </div></AppContext.Provider>;
  }

  // Первый вход: правила и подтверждение 18+ (правила можно открыть и прочитать).
  if (me!.needsTerms && first !== 'legal') {
    return <AppContext.Provider value={ctx}><div className="app"><TermsGate version={me!.termsVersion ?? 1} done={reloadMe} />{toast.node}</div></AppContext.Provider>;
  }
  // Обязательная подписка на канал (сервер тоже не даст купить без неё). Правила и поддержка доступны.
  if (!me!.subscription.ok && !['legal', 'support'].includes(first)) {
    return <AppContext.Provider value={ctx}><div className="app"><SubscribeGate channel={me!.subscription.channel} done={reloadMe} />{toast.node}</div></AppContext.Provider>;
  }
  const review = me!.pendingReview;
  const showReview = !!review && !reviewDone.has(review.id) && !['wallet', 'admin', 'legal'].includes(first) && !(first === 'support');

  let screen;
  switch (first) {
    case 'stars': case 'premium': case 'steam': screen = <Buy key={first} kind={first} />; break;
    case 'orders': screen = <Orders />; break;
    case 'order': screen = <OrderDetail key={second} id={Number(second) || 0} />; break;
    case 'wallet': screen = second === 'topup' ? <TopUp /> : <Wallet />; break;
    case 'profile': screen = <Profile theme={theme.mode} setTheme={theme.set} setLang={setLang} decor={decor} setDecor={setDecor} />; break;
    case 'support': screen = <Support />; break;
    case 'legal': screen = <LegalScreen key={second} id={second ?? 'terms'} />; break;
    case 'reviews': screen = <ReviewsScreen />; break;
    case 'coins': screen = <CoinsScreen />; break;
    case 'giveaways': screen = <GiveawaysScreen />; break;
    case 'leaders': screen = <LeadersScreen />; break;
    case 'giveaway': screen = <GiveawayScreen key={second} id={Number(second) || 0} />; break;
    case 'catalog': screen = <CatalogScreen />; break;
    case 'c': screen = <CategoryScreen key={second} id={second ?? ''} />; break;
    case 'p': screen = <ProductScreen key={second} id={Number(second) || 0} />; break;
    case 'admin': screen = <Suspense fallback={<main className="screen no-tabs"><Skeleton height={300} /></main>}><Admin key={route.parts.join('/')} section={second ?? ''} id={route.parts[2] ?? ''} query={route.params} /></Suspense>; break;
    default: screen = <Home decor={decor} />;
  }
  return <AppContext.Provider value={ctx}>
    <div className="app">
      <Suspense fallback={<main className="screen"><Skeleton height={120} /><Skeleton height={240} /></main>}>{screen}</Suspense>
      {isTab && <TabBar active={first} />}
      {effects && <SeasonEffects season={season} />}
      {showReview && <ReviewSheet order={review!} onClose={() => { setReviewDone((d) => new Set(d).add(review!.id)); reloadMe(); }} />}
      {toast.node}
    </div>
  </AppContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /><Splash /></StrictMode>);
