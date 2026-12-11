import {ServiceScreen} from './Services';
import {CurrencyProvider} from './Currency';
import lightLogo from '../public/Dukoncha-logo/light-theme.svg?no-inline';
import darkLogo from '../public/Dukoncha-logo/dark-theme.svg?no-inline';
import {readPreference,writePreference} from './preferences';
import {canLeavePanels} from './Panels';
import {Wallet} from './Wallet';
import {Access} from './Access';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Icon } from './Icon';
import { copy, type Language } from './i18n';
import { api, telegram, type Category, type Product, type Session } from './model';
import { Owner } from './Owner';
import { Catalog, Checkout, Help, OrderDetail, Orders, ProductScreen } from './Shop';
import { Button, LoadState, useResource } from './ui';
import { Rewards } from './Rewards';
import { Profile, OrderAlerts } from './Profile';
import './style.css';
import './profile.css';

const navigation = [
  { id: 'shop', icon: 'house' }, { id: 'orders', icon: 'package' }, { id: 'help', icon: 'headset' }, { id: 'profile', icon: 'user' },
] as const;
const validScreens = new Set(['shop', 'product', 'checkout', 'orders', 'order', 'help', 'owner', 'profile', 'bonuses', 'invite', 'security', 'preferences', 'wallet', 'review', 'steam', 'premium', 'stars']);
const currentRoute = () => window.location.hash.slice(1) || 'shop';
const systemTheme = () => telegram?.colorScheme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

function useTheme() {
  const [override, setOverride] = useState(() => readPreference('dukoncha-theme'));
  const [system, setSystem] = useState(systemTheme);
  const theme = override === 'dark' || override === 'light' ? override : system;
  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystem(systemTheme());
    if (media.addEventListener) media.addEventListener('change', update);
    else media.addListener(update);
    telegram?.onEvent?.('themeChanged', update);
    return () => {
      if (media.removeEventListener) media.removeEventListener('change', update);
      else media.removeListener(update);
      telegram?.offEvent?.('themeChanged', update);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.backgroundColor = theme === 'dark' ? '#101923' : '#F6F3ED';
    const color = theme === 'dark' ? '#101923' : '#F6F3ED';
    if (telegram?.isVersionAtLeast?.('6.1') !== false) {
      telegram?.setHeaderColor?.(color);
      telegram?.setBackgroundColor?.(color);
    }
  }, [theme]);
  function choose(value: string) {
    writePreference('dukoncha-theme', value);
    setOverride(value);
  }
  return { choose, appliedTheme:theme, mode: override === 'light' || override === 'dark' ? override : 'system' };
}

function useKeyboardLayout() {
  useEffect(() => {
    const viewport = window.visualViewport;
    const root = document.documentElement;
    let openHeight = window.innerHeight;
    let frame = 0;
    function update() {
      const active = document.activeElement;
      const editing = active?.matches('input:not([type=checkbox]):not([type=radio]), textarea, [contenteditable="true"]');
      const height = viewport?.height ?? window.innerHeight;
      if (!editing) openHeight = window.innerHeight;
      const keyboard = editing && (viewport?.scale ?? 1) < 1.1 && Math.max(openHeight, window.innerHeight) - height > 100;
      root.toggleAttribute('data-keyboard', Boolean(keyboard));
    }
    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    }
    viewport?.addEventListener('resize', schedule);
    window.addEventListener('resize', schedule);
    document.addEventListener('focusin', schedule);
    document.addEventListener('focusout', schedule);
    return () => {
      viewport?.removeEventListener('resize', schedule);
      window.removeEventListener('resize', schedule);
      document.removeEventListener('focusin', schedule);
      document.removeEventListener('focusout', schedule);
      cancelAnimationFrame(frame);
      root.removeAttribute('data-keyboard');
    };
  }, []);
}

function App() {
  const [lang, setLang] = useState<Language>(() => readPreference('dukoncha-lang') === 'tj' ? 'tj' : 'ru');
  const [animation,setAnimation] = useState(document.documentElement.dataset.launchAnimation !== 'off');
  const [animateLogo,setAnimateLogo] = useState(() => document.documentElement.dataset.launchAnimation !== 'off' && !matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<Category | 'all'>('all');
  const shopScroll = useRef(0);
  const previousRoute = useRef(currentRoute());
  const approvedNavigation = useRef(false);
  const [route, setRoute] = useState(currentRoute);
  const [requested, idPart] = route.split('/');
  const screen = validScreens.has(requested) ? requested : 'shop';
  const id = /^\d+$/.test(idPart ?? '') ? Number(idPart) : 0;
  const { choose, mode, appliedTheme } = useTheme();
  useKeyboardLayout();
  const labels = copy[lang];
  const start = new URLSearchParams(location.search).get('startapp');
  const session = useResource<Session>(start && !telegram ? '/session?startapp='+encodeURIComponent(start) : '/session');
  const activeTab = ['bonuses','invite','security','preferences','wallet'].includes(screen) ? 'profile' : screen === 'order' ? 'orders' : ['product', 'checkout','steam','premium','stars'].includes(screen) ? 'shop' : screen;
  const back = ['bonuses','invite','security','preferences','wallet'].includes(screen) ? '#profile' : ['product','owner','steam','premium','stars'].includes(screen) ? '#shop'
    : screen === 'checkout' ? `#product/${id}`
      : screen === 'order' ? '#orders' : screen === 'review' ? '#owner' : '';
  const nativeBack = !!telegram?.BackButton && telegram?.isVersionAtLeast?.('6.1') !== false;
  const backRef = useRef(back); backRef.current = back;
  const goBack = useRef(() => {
    if(!backRef.current || !canLeavePanels()) return;
    approvedNavigation.current=true;window.location.hash=backRef.current;
  }).current;
  function changeAnimation(value:boolean){setAnimation(value);if(!value)setAnimateLogo(false);writePreference('dukoncha-launch-animation',value?'on':'off');document.documentElement.dataset.launchAnimation=value?'on':'off';}

  useEffect(() => {
    const navigate = () => {
      const next=currentRoute();
      if(!approvedNavigation.current && !canLeavePanels()){history.replaceState(null,'','#'+previousRoute.current);return;}
      approvedNavigation.current=false;
      previousRoute.current=next;setRoute(next);
    };
    const trackScroll=()=>{if(previousRoute.current==='shop')shopScroll.current=window.scrollY;};
    const followLink=(event:MouseEvent)=>{
      const link=(event.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
      if(!link || link.hash===location.hash)return;
      if(!canLeavePanels()){event.preventDefault();return;}
      approvedNavigation.current=true;
    };
    document.addEventListener('click',followLink,true);
    window.addEventListener('scroll',trackScroll,{passive:true});
    history.scrollRestoration='manual';
    window.addEventListener('hashchange', navigate);
    if(location.pathname==='/web' && currentRoute().startsWith('handoff/')) {
      const token=currentRoute().slice(8);history.replaceState(null,'','#security');
      void api('/access/handoff','POST',{token}).then(()=>location.reload()).catch(()=>session.refresh());
    }
    telegram?.ready?.();
    telegram?.expand?.();
    return () => {window.removeEventListener('hashchange', navigate);window.removeEventListener('scroll',trackScroll);document.removeEventListener('click',followLink,true);};
  }, []);
  useLayoutEffect(() => {
    const frame=requestAnimationFrame(()=>window.scrollTo(0,screen==='shop'?shopScroll.current:0));
    return ()=>cancelAnimationFrame(frame);
  }, [route,session.data]);
  useEffect(() => {
    if(!nativeBack)return;
    const button=telegram!.BackButton!;
    button.onClick(goBack);
    return ()=>{button.offClick(goBack);button.hide();};
  }, [nativeBack,goBack]);
  useEffect(()=>{
    if(!nativeBack)return;
    if(back)telegram!.BackButton!.show();else telegram!.BackButton!.hide();
  },[back,nativeBack]);

  function changeLanguage(next: Language) {
    setLang(next);
    writePreference('dukoncha-lang', next);
    document.documentElement.lang = next === 'tj' ? 'tg' : 'ru';
  }
  useEffect(() => { document.documentElement.lang = lang === 'tj' ? 'tg' : 'ru'; }, [lang]);

  function orderDone() {
    window.history.replaceState(null, '', '#orders');
    setRoute('orders');
  }

  return <div className="shell">
    <header className="topbar">
      <div className="header-start">{back && !nativeBack && <Button className="header-back" variant="compact" icon="arrow" aria-label={labels.back} onClick={goBack}/>}<a className="brand" href="#shop" aria-label="Дӯконча / Dukoncha">
        <span onAnimationEnd={()=>setAnimateLogo(false)} className={'brand-mark logo-reveal'+(animateLogo?' launch-once':'')}><img src={appliedTheme==='dark'?darkLogo:lightLogo} width="39" height="39" alt="" /></span>
        <span><strong>Дӯконча</strong><small>Dukoncha</small></span>
      </a></div>
      <div className="top-actions">
        {session.data?.owner && <Button variant="compact" icon="lock" aria-label={labels.owner} href="#owner" />}

      </div>
    </header>
    <main data-screen={screen}>
      {session.data && <OrderAlerts labels={labels} enabled={session.data.notifications} />}
      {session.data && ['profile','preferences'].includes(screen) ? <Profile settings={screen==='preferences'} session={session.data} labels={labels} lang={lang}
        animation={animation} changeAnimation={changeAnimation} language={changeLanguage} mode={mode} theme={choose} refresh={session.refresh} /> :
      session.data ? <Screens session={session.data} refreshSession={session.refresh} screen={screen}
        query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} id={id} lang={lang} orderDone={orderDone} /> : location.pathname==='/web' && session.error==='auth' ? <Access lang={lang}/> : <LoadState labels={labels} error={session.error} retry={session.refresh} />}
    </main>
    <nav className="bottom-nav" aria-label={labels.navigation}>
      {navigation.map((tab) => <a key={tab.id} href={`#${tab.id}`} aria-current={activeTab === tab.id ? 'page' : undefined}>
        <Icon name={tab.icon} /><span>{labels[tab.id]}</span>
      </a>)}
    </nav>
  </div>;
}

function Screens({ session, refreshSession, screen, id, lang, orderDone, query, setQuery, filter, setFilter }: {
  query:string; setQuery:(value:string)=>void; filter:Category|'all'; setFilter:(value:Category|'all')=>void;
  session: Session; refreshSession: () => void; screen: string; id: number; lang: Language; orderDone: () => void;
}) {
  const products = useResource<Product[]>('/products');
  const labels = copy[lang];
  if (screen==='steam'||screen==='premium'||screen==='stars')return <ServiceScreen key={screen} kind={screen} lang={lang} session={session}/>;
  if (screen === 'wallet') return session.channel==='web' ? <Wallet lang={lang}/> : <p>{labels.forbidden}</p>;
  if (screen === 'review') return session.owner ? <Wallet lang={lang} owner/> : <p>{labels.forbidden}</p>;
  if (screen === 'security') return <Access lang={lang} security/>;
  if (screen === 'bonuses' || screen === 'invite') return <Rewards key={screen} invite={screen === 'invite'} demo={session.demo} labels={labels} />;
  if (screen === 'owner') return <Owner lang={lang} labels={labels} session={session}
    refreshSession={refreshSession} refreshCatalog={products.refresh} />;
  if (screen === 'help') return <Help labels={labels} session={session} />;
  if (screen === 'orders') return <Orders lang={lang} labels={labels} />;
  if (screen === 'order') return <OrderDetail session={session} key={id} id={id} lang={lang} labels={labels} />;
  if (!products.data) return <LoadState labels={labels} error={products.error} retry={products.refresh} />;
  const product = products.data.find((item) => item.id === id);
  if (screen === 'product') return <ProductScreen product={product} labels={labels} lang={lang} />;
  if (screen === 'checkout') return <Checkout key={id} id={id} product={product} labels={labels} lang={lang}
    done={() => { orderDone(); products.refresh(); }} refresh={products.refresh} />;
  return <Catalog products={products.data} labels={labels} lang={lang} query={query} setQuery={setQuery} filter={filter} setFilter={setFilter} />;
}

createRoot(document.getElementById('root')!).render(<CurrencyProvider><App /></CurrencyProvider>);
