import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fill } from '../i18n';
import { num, rub, tjs } from '../lib/format';
import { useQuery, useStored } from '../lib/hooks';
import { haptic, openLink } from '../lib/telegram';
import { Button, Card, Empty, ErrorState, Field, Group, Icon, Row, Screen, Sheet, Skeleton, useApp } from '../ui';
import { Lightbox } from '../ui/Lightbox';
import { Checkout } from './Checkout';

/* ---------- типы и помощники ---------- */
export type InputType = 'tg_username' | 'game_id' | 'tiktok' | 'steam_login' | 'install_id' | 'none' | 'tg_login' | 'tiktok_login' | 'email';
export const isLogin = (t: InputType) => t === 'tg_login' || t === 'tiktok_login';
export type Category = {
  id: string; title: string; title_tj: string; subtitle: string; subtitle_tj: string; description: string; icon: string;
  layout: 'packages' | 'listings'; input_type: InputType; input_label: string; input_hint: string; delivery: 'manual' | 'code'; redeem_url: string;
  area: Area; popular: boolean;
};
export type Area = 'telegram' | 'games' | 'ai' | 'social' | 'services';
export type ShopItem = { id: number; category_id: string; section?: string; title: string; title_tj: string; image: string; units: number | null; region: string; price: number; compare_at: number | null; stock: number | null };
export type Shop = { categories: Category[]; products: ShopItem[] };

const inputOk: Record<InputType, (v: string) => boolean> = {
  none: () => true,
  game_id: (v) => /^\d{5,14}$/.test(v.trim()),
  tg_username: (v) => /^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(v.trim()),
  tiktok: (v) => /^@?[A-Za-z0-9_.]{2,24}$/.test(v.trim()),
  steam_login: (v) => /^[A-Za-z0-9_.-]{2,64}$/.test(v.trim()),
  install_id: (v) => /^[0-9a-fA-F]{32}$/.test(v.trim()),
  email: (v) => /^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.[a-z]{2,24}$/i.test(v.trim()),
  tg_login: (v) => /^\+?\d{8,15}$/.test(v.replace(/[\s()-]/g, '')),
  tiktok_login: (v) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(v.trim()) || /^\+?\d{8,15}$/.test(v.replace(/[\s()-]/g, ''))
    || (/^@?[A-Za-z0-9_.]{2,24}$/.test(v.trim()) && !/^(.)\1+$/.test(v.trim().replace(/^@/, ''))),
};
const clean = (type: InputType, v: string) => type === 'none' ? '' : type === 'tg_login' ? '+' + v.replace(/[\s()+-]/g, '') : type === 'tiktok_login' ? v.trim().replace(/^@/, '') : type === 'email' ? v.trim().toLowerCase() : v.trim().replace(/^@/, '');

/** Что вводит покупатель: получатель, а для товаров «через вход» — ещё пароль и согласие. */
export type Recipient = { value: string; secret: string; consent: boolean };
export const emptyRecipient: Recipient = { value: '', secret: '', consent: false };
/** Пароль TikTok: от 6 символов, не один повторяющийся символ и не совпадает с логином (так же проверяет сервер). */
export function passwordProblem(type: InputType, r: Recipient): 'required' | 'short' | 'same' | null {
  if (type !== 'tiktok_login') return null;
  if (!r.secret) return 'required';
  if (r.secret.length < 6 || /^(.)\1+$/.test(r.secret)) return 'short';
  if (r.secret === clean(type, r.value)) return 'same';
  return null;
}
export function recipientValid(type: InputType, r: Recipient) {
  if (!inputOk[type](r.value)) return false;
  if (isLogin(type) && !r.consent) return false;
  if (passwordProblem(type, r)) return false;
  return r.secret.length <= 128;
}
/** Тело заказа и строка «Получатель» для окна подтверждения. */
export function recipientPayload(type: InputType, r: Recipient) {
  return { recipient: clean(type, r.value), ...(isLogin(type) ? { secret: r.secret } : {}) };
}
export function recipientShown(type: InputType, r: Recipient) {
  if (type === 'none') return undefined;
  return (type === 'tg_username' || type === 'tiktok' ? '@' : '') + clean(type, r.value);
}

/** Поле(я) получателя для любого типа товара. Ошибка — только после попытки купить. */
export function RecipientInput({ type, label, hint, value, onChange, touched, aside }: {
  type: InputType; label?: string; hint?: string; value: Recipient; onChange(r: Recipient): void; touched: boolean; aside?: ReactNode;
}) {
  const { t } = useApp();
  const [show, setShow] = useState(false);
  if (type === 'none') return null;
  const set = (patch: Partial<Recipient>) => onChange({ ...value, ...patch });
  const placeholder = type === 'game_id' ? '291757423' : type === 'install_id' ? t.installHint : type === 'tg_login' ? '+992 900 12 34 56'
    : type === 'tiktok_login' ? t.tiktokLoginPh : type === 'steam_login' ? t.steamLoginPh : type === 'email' ? 'name@gmail.com' : 'username';
  const icon = type === 'game_id' || type === 'install_id' ? 'gamepad' : type === 'tg_login' ? 'user' : type === 'email' ? 'mail' : 'at';
  const login = isLogin(type);
  return <>
    <Field label={label ?? (type === 'tg_login' ? t.tgLoginPhone : type === 'tiktok_login' ? t.tiktokLogin : '')} value={value.value} onChange={(v) => set({ value: v })}
      inputMode={type === 'game_id' ? 'numeric' : type === 'tg_login' ? 'tel' : type === 'email' ? 'email' : 'text'} prefix={<Icon name={icon} />} placeholder={placeholder} aside={aside}
      error={touched && !inputOk[type](value.value) && t.inputError} hint={hint || undefined} />
    {login && <>
      <label className="field">
        <span className="field-label"><span className="t-caps">{type === 'tg_login' ? t.tgCloudPassword : t.tiktokPassword}</span>
          <button type="button" className="link-btn" onClick={() => setShow(!show)}>{show ? t.hide : t.show}</button></span>
        <span className={'field-box' + (touched && passwordProblem(type, value) ? ' invalid' : '')}>
          <span className="prefix"><Icon name="shield" /></span>
          <input type={show ? 'text' : 'password'} value={value.secret} onChange={(e) => set({ secret: e.target.value })} maxLength={128}
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} placeholder={type === 'tg_login' ? t.tgCloudPasswordPh : ''} />
        </span>
        {touched && passwordProblem(type, value) ? <span className="field-error">{{ required: t.passwordRequired, short: t.passwordShort, same: t.passwordSame }[passwordProblem(type, value)!]}</span>
          : <span className="field-hint t-foot">{type === 'tg_login' ? t.tgCloudPasswordHint : t.tiktokPasswordHint}</span>}
      </label>
      <div className="login-note"><Icon name="shield" /><span className="t-foot">{t.loginNote}</span></div>
      <button type="button" className="check-row" aria-pressed={value.consent} onClick={() => set({ consent: !value.consent })}>
        <span className="checkbox">{value.consent && <Icon name="check" size={16} />}</span>
        <span className="t-sub" style={{ color: touched && !value.consent ? 'var(--danger)' : 'var(--text)' }}>{t.loginConsent}</span>
      </button>
    </>}
  </>;
}
/** Категория Premium «через вход» показывается внутри экрана Premium, а не отдельной плиткой. */
export const PREMIUM_LOGIN = 'tg-premium-login';

/**
 * Покупка в два шага: сначала товар выбран на экране, потом лист «Данные для заказа» (получатель, для входа — пароль и согласие),
 * потом подтверждение с балансом. Поля не мешают выбирать товар. Получатель запоминается (sessionStorage), пароль — только в памяти.
 */
export function BuyFlow({ type, label, hint, storeKey, what, price, title, body, onClose, forMe, note }: {
  type: InputType; label?: string; hint?: string; storeKey: string; what: string; price: number; title: string;
  body(r: Recipient): Record<string, unknown>; onClose(): void; forMe?: string; note?: ReactNode;
}) {
  const { t } = useApp();
  const [value, setValue] = useStored(storeKey, '');
  const [secret, setSecret] = useState('');
  const [consent, setConsent] = useState(false);
  const rec: Recipient = { value, secret, consent };
  const [touched, setTouched] = useState(false);
  const [confirm, setConfirm] = useState(type === 'none');
  if (confirm) return <Checkout price={price} title={title} what={what} onClose={onClose}
    recipientText={recipientShown(type, rec)} login={isLogin(type)} body={body(rec)} />;
  const next = () => { setTouched(true); if (recipientValid(type, rec)) { haptic.tap(); setConfirm(true); } else haptic.error(); };
  return <Sheet title={t.orderData} onClose={onClose}>
    <div className="card">
      <div className="summary">
        <div className="line"><span className="muted">{t.product}</span><span>{what}</span></div>
        <div className="line total"><span>{t.price}</span><span>{tjs(price)}</span></div>
      </div>
    </div>
    {note}
    <Card tight>
      <RecipientInput type={type} label={isLogin(type) ? undefined : label} hint={hint} touched={touched}
        value={rec} onChange={(r) => { setValue(r.value); setSecret(r.secret); setConsent(r.consent); }}
        aside={forMe ? <button type="button" className="link-btn" onClick={() => setValue(forMe)}>{t.forMe}</button> : undefined} />
    </Card>
    <Button onClick={next}>{t.next}</Button>
  </Sheet>;
}

const off = (price: number, was: number | null) => was && was > price ? Math.round((1 - price / was) * 100) : 0;

export function useShop() { return useQuery<Shop>('/shop'); }
function useTitle() {
  const { lang } = useApp();
  return (x: { title: string; title_tj: string }) => lang === 'tj' && x.title_tj ? x.title_tj : x.title;
}

/** Строка с ценой: новая, зачёркнутая старая и бейдж скидки. */
export function Price({ price, was, big }: { price: number; was: number | null; big?: boolean }) {
  const pct = off(price, was);
  return <span className="price-line">
    <b className={big ? 't-title num' : 'num'}>{tjs(price)}</b>
    {pct > 0 && <><s className="price-old num">{tjs(was!)}</s><span className="discount">−{pct}%</span></>}
  </span>;
}

/* ---------- каталог как библиотека приложений iOS: плитки 4 в ряд ---------- */
type Tile = { key: string; href: string; icon: string; label: string; area: Area; popular: boolean; pos: number };
const AREAS: Area[] = ['telegram', 'ai', 'games', 'social', 'services'];

/** Все плитки каталога: Stars/Premium/Steam — свои экраны, остальное — категории из базы. */
function useTiles() {
  const shop = useShop();
  const title = useTitle();
  const tiles: Tile[] = [
    { key: 'stars', href: '#/stars', icon: '/catalog/icons/stars.svg', label: 'Stars', area: 'telegram', popular: true, pos: -3 },
    { key: 'premium', href: '#/premium', icon: '/catalog/icons/premium.svg', label: 'Premium', area: 'telegram', popular: true, pos: -2 },
    { key: 'steam', href: '#/steam', icon: '/catalog/icons/steam.webp', label: 'Steam', area: 'games', popular: false, pos: -1 },
    ...(shop.data?.categories ?? []).filter((c) => c.id !== PREMIUM_LOGIN)
      .map((c, i) => ({ key: c.id, href: '#/c/' + c.id, icon: c.icon, label: title(c), area: c.area ?? 'games', popular: !!c.popular, pos: i })),
  ];
  return { tiles, loading: !shop.data && !shop.error };
}

function AppTile({ tile }: { tile: Tile }) {
  return <a className="app-tile" href={tile.href} onClick={() => haptic.tap()}>
    <img src={tile.icon} alt="" loading="lazy" decoding="async" /><span>{tile.label}</span>
  </a>;
}

/** Главная: популярное — 7 плиток и «Все» восьмой, без горизонтальной прокрутки. */
export function CategoryStrip() {
  const { t } = useApp();
  const { tiles, loading } = useTiles();
  const popular = tiles.filter((x) => x.popular).slice(0, 7);
  return <section className="group">
    <div className="group-header group-header-row"><span className="t-caps">{t.popular}</span><a className="link-btn t-sub" href="#/catalog" onClick={() => haptic.tap()}>{t.all}</a></div>
    <div className="card app-grid">
      {loading ? Array.from({ length: 8 }, (_, i) => <span key={i} className="app-tile"><span className="skeleton app-tile-ph" /></span>)
        : <>
          {popular.map((x) => <AppTile key={x.key} tile={x} />)}
          <a className="app-tile" href="#/catalog" onClick={() => haptic.tap()}>
            <span className="app-tile-all"><Icon name="grid" size={26} /></span><span>{t.all}</span>
          </a>
        </>}
    </div>
  </section>;
}

/** #/catalog — все товары по разделам: Telegram, ИИ, игры, соцсети. Поиск по названию. */
export function CatalogScreen() {
  const { t } = useApp();
  const { tiles, loading } = useTiles();
  const [q, setQ] = useState('');
  const query = q.trim().toLowerCase();
  const found = query ? tiles.filter((x) => x.label.toLowerCase().includes(query)) : tiles;
  return <Screen title={t.catalog} back="" tabs={false}>
    <Field value={q} onChange={setQ} placeholder={t.catalogSearch} prefix={<Icon name="search" />} />
    {loading && <Skeleton height={220} />}
    {!loading && AREAS.map((area) => {
      const list = found.filter((x) => x.area === area).sort((a, b) => a.pos - b.pos);
      if (!list.length) return null;
      return <section key={area} className="group">
        <div className="group-header t-caps">{t['area_' + area as keyof typeof t] as string}</div>
        <div className="card app-grid">{list.map((x) => <AppTile key={x.key} tile={x} />)}</div>
      </section>;
    })}
    {!loading && !found.length && <Empty icon="search" title={t.catalogNotFound} />}
  </Screen>;
}

/* ---------- главная: быстрая покупка (как блок Playerok) ---------- */
type StarsCatalog = { stars: { packages: { units: number; price: number }[] }; steam: { presets: { units: number; price: number }[] } };

export function QuickBuy() {
  const { t, me } = useApp();
  const shop = useShop();
  const services = useQuery<StarsCatalog>('/catalog');
  const title = useTitle();
  const packCats = (shop.data?.categories ?? []).filter((c) => c.layout === 'packages' && c.id !== PREMIUM_LOGIN);
  const tabs = [{ id: 'stars', icon: '/catalog/icons/telegram.webp' }, { id: 'steam', icon: '/catalog/icons/steam.webp' }, ...packCats.map((c) => ({ id: c.id, icon: c.icon }))];
  const [tab, setTab] = useStored('qb-tab', 'stars');
  const [pick, setPick] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => { setPick(null); }, [tab]);

  const cat = packCats.find((c) => c.id === tab);
  type Opt = { key: number; label: ReactNode; sub?: string; price: number; was: number | null; productId?: number; units: number };
  const options: Opt[] = useMemo(() => {
    if (tab === 'stars') return (services.data?.stars.packages ?? []).map((p) => ({ key: p.units, label: <>{num(p.units)} <small>Stars</small></>, price: p.price, was: null, units: p.units }));
    if (tab === 'steam') return (services.data?.steam.presets ?? []).map((p) => ({ key: p.units, label: rub(p.units), price: p.price, was: null, units: p.units }));
    return (shop.data?.products ?? []).filter((p) => p.category_id === tab).map((p) => ({ key: p.id, label: p.units ? num(p.units) : title(p), sub: p.region, price: p.price, was: p.compare_at, productId: p.id, units: p.units ?? 1 }));
  }, [tab, shop.data, services.data, title]);
  const chosen = options.find((o) => o.key === pick) ?? options[0];
  const type: InputType = tab === 'stars' ? 'tg_username' : tab === 'steam' ? 'steam_login' : cat?.input_type ?? 'none';
  const label = tab === 'stars' ? t.username : tab === 'steam' ? t.steamLogin : cat?.input_label;
  const name = tab === 'stars' ? 'Telegram Stars' : tab === 'steam' ? 'Steam' : cat ? title(cat) : '';
  if (!shop.data && !services.data) return <Skeleton height={260} />;
  if (!tabs.length) return null;

  return <section className="group">
    <div className="group-header t-caps">{t.quickBuy}</div>
    <Card>
      <div className="qb-tabs" role="tablist">{tabs.map((x) =>
        <button key={x.id} type="button" role="tab" aria-selected={x.id === tab} onClick={() => { haptic.tap(); setTab(x.id); }}><img src={x.icon} alt="" /></button>)}
      </div>
      <div>
        <div className="t-headline">{name}{tab !== 'stars' && tab !== 'steam' && cat?.subtitle ? ` · ${title({ title: cat.subtitle, title_tj: cat.subtitle_tj })}` : ''}</div>
        <div className="badges"><span className="pill-badge"><Icon name={cat?.delivery === 'code' ? 'tag' : 'clock'} size={14} />{cat?.delivery === 'code' ? t.deliveryCode : t.deliveryManual}</span></div>
      </div>
      <div className="options">{options.map((o) =>
        <button key={o.key} type="button" className="option" aria-pressed={o.key === chosen?.key} onClick={() => { haptic.tap(); setPick(o.key); }}>
          <b>{o.label}</b>{o.sub && <small>{o.sub}</small>}<small>{tjs(o.price)}</small>
        </button>)}
      </div>
      {chosen && <>
        <div className="card-row"><span className="t-sub">{t.toPay}</span><Price price={chosen.price} was={chosen.was} big /></div>
        <Button onClick={() => { haptic.tap(); setOpen(true); }}>{fill(t.buyFor, { price: tjs(chosen.price) })}</Button>
      </>}
    </Card>
    {open && chosen && <BuyFlow key={tab + chosen.key} type={type} label={label} hint={cat?.input_hint} storeKey={'qb-input-' + tab}
      price={chosen.price} title={name} onClose={() => setOpen(false)} forMe={tab === 'stars' ? me.user.username : undefined}
      what={`${name} · ${typeof chosen.label === 'string' ? chosen.label : num(chosen.units)}`}
      body={(r) => chosen.productId ? { kind: 'product', productId: chosen.productId, ...recipientPayload(type, r) } : { kind: tab, units: chosen.units, recipient: clean(type, r.value) }} />}
  </section>;
}

/* ---------- страница категории ---------- */
export function CategoryScreen({ id }: { id: string }) {
  const { t } = useApp();
  const shop = useShop();
  const title = useTitle();
  if (shop.error && !shop.data) return <Screen back="catalog" tabs={false}><ErrorState error={shop.error} retry={shop.reload} /></Screen>;
  if (!shop.data) return <Screen back="catalog" tabs={false}><Skeleton height={80} /><Skeleton height={400} /></Screen>;
  const cat = shop.data.categories.find((c) => c.id === id);
  const items = shop.data.products.filter((p) => p.category_id === id);
  if (!cat) return <Screen back="catalog" tabs={false}><Empty icon="bag" title={t.catalogEmpty} /></Screen>;
  return <Screen back="catalog" tabs={false}>
    <div className="cat-head">
      <img src={cat.icon} alt="" />
      <div><h1 className="t-title">{title(cat)}</h1><span className="t-sub">{title({ title: cat.subtitle, title_tj: cat.subtitle_tj })}</span></div>
    </div>
    {cat.description && <span className="t-sub">{cat.description}</span>}
    {cat.layout === 'listings' || items.some((p) => p.units === null)
      ? <SectionedGrid cat={cat} items={items} />
      : <PackagesBuy cat={cat} items={items} />}
    {!items.length && <Empty icon="bag" title={t.catalogEmpty} />}
  </Screen>;
}

/** Категория с разделами: пакеты (алмазы, монеты) — сеткой с покупкой, штучные (машины) — карточками. */
function SectionedGrid({ cat, items }: { cat: Category; items: ShopItem[] }) {
  const title = useTitle();
  const sections = [...new Set(items.map((p) => p.section ?? ''))];
  const packs = items.filter((p) => p.units !== null);
  return <>
    {packs.length > 0 && <PackagesBuy cat={cat} items={packs} grouped />}
    {sections.map((sec) => {
      const list = items.filter((p) => (p.section ?? '') === sec && p.units === null);
      if (!list.length) return null;
      return <section key={sec} className="group">{sec && <div className="group-header t-caps">{sec}</div>}<Listings items={list} title={title} /></section>;
    })}
  </>;
}

function Listings({ items, title }: { items: ShopItem[]; title: (x: { title: string; title_tj: string }) => string }) {
  const { t } = useApp();
  return <div className="listing-grid">{items.map((p) => <a key={p.id} className="listing" href={'#/p/' + p.id} onClick={() => haptic.tap()}>
          <span className="listing-img"><img src={p.image} alt="" loading="lazy" />
            {off(p.price, p.compare_at) > 0 && <span className="discount on-img">−{off(p.price, p.compare_at)}%</span>}
            {p.stock === 1 && <span className="pill-badge on-img">{t.lastOne}</span>}</span>
          <span className="listing-title">{title(p)}</span>
          <Price price={p.price} was={p.compare_at} />
        </a>)}</div>;
}

function PackagesBuy({ cat, items, grouped }: { cat: Category; items: ShopItem[]; grouped?: boolean }) {
  const { t } = useApp();
  const title = useTitle();
  const regions = [...new Set(items.map((i) => i.region))];
  const [region, setRegion] = useState(regions[0] ?? '');
  const [pick, setPick] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const visible = items.filter((i) => i.region === region);
  const sections = grouped ? [...new Set(visible.map((i) => i.section ?? ''))] : [''];
  // Нажали на пакет — сразу лист с данными: сначала выбор, потом ввод. Ничего не перекрывает сетку.
  const grid = (list: ShopItem[]) => <div className="pack-grid">{list.map((p) =>
      <button key={p.id} type="button" className="pack" aria-pressed={p.id === pick} onClick={() => { haptic.tap(); setPick(p.id); setOpen(true); }}>
        <img src={p.image} alt="" loading="lazy" />
        <span className="pack-body"><b>{p.units ? num(p.units) : title(p)}</b><Price price={p.price} was={p.compare_at} /></span>
      </button>)}
    </div>;
  const chosen = visible.find((i) => i.id === pick) ?? null;
  return <>
    {regions.length > 1 && <div className="chips">{regions.map((r) => <button key={r} type="button" className="chip" aria-pressed={r === region} onClick={() => { setRegion(r); setPick(null); }}>{r || t.all}</button>)}</div>}
    {grouped ? sections.map((sec) => <section key={sec} className="group">{sec && <div className="group-header t-caps">{sec}</div>}{grid(visible.filter((i) => (i.section ?? '') === sec))}</section>) : grid(visible)}
    {open && chosen && <BuyFlow key={chosen.id} type={cat.input_type} label={cat.input_label} hint={cat.input_hint} storeKey={'cat-input-' + cat.id}
      price={chosen.price} title={title(cat)} onClose={() => setOpen(false)}
      what={`${title(cat)} · ${chosen.units ? num(chosen.units) : title(chosen)}${chosen.region ? ' · ' + chosen.region : ''}`}
      body={(r) => ({ kind: 'product', productId: chosen.id, ...recipientPayload(cat.input_type, r) })} />}
  </>;
}

/* ---------- карточка товара (машина CPM2, NFT-подарок) ---------- */
type ProductFull = Omit<ShopItem, 'image' | 'category_id'> & { category: Category; description: string; description_tj: string; images: string[] };

/** Простой безопасный формат описания: абзацы, **жирный**, строки «•/-». Без HTML. */
/** Ссылки https:// в описании — нажимаются и открываются через Telegram (Mini App остаётся открытым). Другие схемы — просто текст. */
function linkify(text: string) {
  return text.split(/(https:\/\/[^\s<>"']+)/g).map((part, k) => k % 2
    ? <a key={k} className="rich-link" href={part} onClick={(e) => { e.preventDefault(); haptic.tap(); openLink(part); }}>{part.replace(/^https:\/\/(www\.)?/, '').replace(/^(docs\.google\.com)\/.*/, '$1 — открыть инструкцию').slice(0, 60)}</a>
    : part);
}

function Rich({ text }: { text: string }) {
  return <div className="rich">{text.split('\n').map((line, i) => {
    if (!line.trim()) return <br key={i} />;
    const parts = line.replace(/^\s*[-•]\s*/, '• ').split(/\*\*(.+?)\*\*/g);
    return <p key={i}>{parts.map((part, j) => j % 2 ? <b key={j}>{part}</b> : <Fragment key={j}>{linkify(part)}</Fragment>)}</p>;
  })}</div>;
}

export function ProductScreen({ id }: { id: number }) {
  const { t, lang } = useApp();
  const data = useQuery<ProductFull>('/shop/products/' + id);
  const [open, setOpen] = useState(false);
  const [slide, setSlide] = useState(0);
  const [zoom, setZoom] = useState<number | null>(null);
  const title = useTitle();
  const track = useRef<HTMLDivElement>(null);
  if (data.error && !data.data) return <Screen back="" tabs={false}>{data.error.status === 404 ? <Empty icon="bag" title={t.soldOut} action={<Button small href="#/">{t.toShop}</Button>} /> : <ErrorState error={data.error} retry={data.reload} />}</Screen>;
  if (!data.data) return <Screen back="" tabs={false}><Skeleton height={340} /><Skeleton height={200} /></Screen>;
  const p = data.data, cat = p.category;
  const desc = lang === 'tj' && p.description_tj ? p.description_tj : p.description;
  return <Screen back={'c/' + cat.id} tabs={false}>
    <div className="gallery">
      <div className="gallery-track" ref={track} onScroll={(e) => setSlide(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {p.images.map((src, i) => <img key={src} className="zoomable" src={src} alt="" loading={i ? 'lazy' : 'eager'} onClick={() => setZoom(i)} />)}
      </div>
      {p.images.length > 1 && <div className="dots">{p.images.map((src, i) => <i key={src} className={i === slide ? 'on' : ''} />)}</div>}
    </div>
    {zoom !== null && <Lightbox images={p.images} start={zoom} closeLabel={t.close} onClose={() => setZoom(null)} />}
    <div>
      <span className="t-foot">{title(cat)}</span>
      <h1 className="t-title">{title(p)}</h1>
      <div style={{ marginTop: 8 }}><Price price={p.price} was={p.compare_at} big /></div>
    </div>
    <Group>
      <Row icon={<img className="tile" src={cat.icon} alt="" />} title={t.delivery} value={cat.delivery === 'code' ? t.deliveryCode : t.deliveryManual} />
      {p.region && <Row title={t.region} value={p.region} />}
      {p.stock !== null && <Row title={fill(t.left, { n: p.stock })} value={p.stock === 1 ? t.lastOne : ''} />}
    </Group>
    {desc && <Group header={t.description}><div style={{ padding: 16 }}><Rich text={desc} /></div></Group>}
    <Button onClick={() => { haptic.tap(); setOpen(true); }}>{fill(t.buyFor, { price: tjs(p.price) })}</Button>
    {open && <BuyFlow type={cat.input_type} label={cat.input_label} hint={cat.input_hint} storeKey={'product-input-' + id}
      price={p.price} title={title(cat)} what={title(p)} onClose={() => setOpen(false)}
      body={(r) => ({ kind: 'product', productId: p.id, ...recipientPayload(cat.input_type, r) })} />}
  </Screen>;
}
