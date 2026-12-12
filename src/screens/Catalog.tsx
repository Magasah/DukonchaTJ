import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { fill } from '../i18n';
import { num, rub, tjs } from '../lib/format';
import { useQuery, useStored } from '../lib/hooks';
import { haptic } from '../lib/telegram';
import { Button, Card, Empty, ErrorState, Field, Group, Icon, Row, Screen, Skeleton, useApp } from '../ui';
import { Checkout } from './Checkout';

/* ---------- типы и помощники ---------- */
export type InputType = 'tg_username' | 'game_id' | 'tiktok' | 'steam_login' | 'install_id' | 'none' | 'tg_login' | 'tiktok_login';
export const isLogin = (t: InputType) => t === 'tg_login' || t === 'tiktok_login';
export type Category = {
  id: string; title: string; title_tj: string; subtitle: string; subtitle_tj: string; description: string; icon: string;
  layout: 'packages' | 'listings'; input_type: InputType; input_label: string; input_hint: string; delivery: 'manual' | 'code'; redeem_url: string;
};
export type ShopItem = { id: number; category_id: string; section?: string; title: string; title_tj: string; image: string; units: number | null; region: string; price: number; compare_at: number | null; stock: number | null };
export type Shop = { categories: Category[]; products: ShopItem[] };

const inputOk: Record<InputType, (v: string) => boolean> = {
  none: () => true,
  game_id: (v) => /^\d{5,14}$/.test(v.trim()),
  tg_username: (v) => /^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(v.trim()),
  tiktok: (v) => /^@?[A-Za-z0-9_.]{2,24}$/.test(v.trim()),
  steam_login: (v) => /^[A-Za-z0-9_.-]{2,64}$/.test(v.trim()),
  install_id: (v) => /^[0-9a-fA-F]{32}$/.test(v.trim()),
  tg_login: (v) => /^\+?\d{8,15}$/.test(v.replace(/[\s()-]/g, '')),
  tiktok_login: (v) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(v.trim()) || /^\+?\d{8,15}$/.test(v.replace(/[\s()-]/g, '')) || /^@?[A-Za-z0-9_.]{2,24}$/.test(v.trim()),
};
const clean = (type: InputType, v: string) => type === 'none' ? '' : type === 'tg_login' ? '+' + v.replace(/[\s()+-]/g, '') : type === 'tiktok_login' ? v.trim().replace(/^@/, '') : v.trim().replace(/^@/, '');

/** Что вводит покупатель: получатель, а для товаров «через вход» — ещё пароль и согласие. */
export type Recipient = { value: string; secret: string; consent: boolean };
export const emptyRecipient: Recipient = { value: '', secret: '', consent: false };
export function recipientValid(type: InputType, r: Recipient) {
  if (!inputOk[type](r.value)) return false;
  if (isLogin(type) && !r.consent) return false;
  if (type === 'tiktok_login' && !r.secret) return false;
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
    : type === 'tiktok_login' ? t.tiktokLoginPh : type === 'steam_login' ? t.steamLoginPh : 'username';
  const icon = type === 'game_id' || type === 'install_id' ? 'gamepad' : type === 'tg_login' ? 'user' : 'at';
  const login = isLogin(type);
  return <>
    <Field label={label ?? (type === 'tg_login' ? t.tgLoginPhone : type === 'tiktok_login' ? t.tiktokLogin : '')} value={value.value} onChange={(v) => set({ value: v })}
      inputMode={type === 'game_id' ? 'numeric' : type === 'tg_login' ? 'tel' : 'text'} prefix={<Icon name={icon} />} placeholder={placeholder} aside={aside}
      error={touched && !inputOk[type](value.value) && t.inputError} hint={hint || undefined} />
    {login && <>
      <label className="field">
        <span className="field-label"><span className="t-caps">{type === 'tg_login' ? t.tgCloudPassword : t.tiktokPassword}</span>
          <button type="button" className="link-btn" onClick={() => setShow(!show)}>{show ? t.hide : t.show}</button></span>
        <span className={'field-box' + (touched && type === 'tiktok_login' && !value.secret ? ' invalid' : '')}>
          <span className="prefix"><Icon name="shield" /></span>
          <input type={show ? 'text' : 'password'} value={value.secret} onChange={(e) => set({ secret: e.target.value })} maxLength={128}
            autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} placeholder={type === 'tg_login' ? t.tgCloudPasswordPh : ''} />
        </span>
        {touched && type === 'tiktok_login' && !value.secret ? <span className="field-error">{t.passwordRequired}</span>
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

/* ---------- главная: ряд игр под баннерами ---------- */
export function CategoryStrip() {
  const { t } = useApp();
  const shop = useShop();
  const title = useTitle();
  const fixed = [
    { href: '#/stars', icon: '/catalog/icons/telegram.webp', label: 'Telegram' },
    { href: '#/steam', icon: '/catalog/icons/steam.webp', label: 'Steam' },
  ];
  const cats = shop.data?.categories ?? [];
  return <section className="group">
    <div className="group-header t-caps">{t.games}</div>
    <div className="strip">
      {fixed.map((x) => <a key={x.href} className="app-icon" href={x.href} onClick={() => haptic.tap()}><img src={x.icon} alt="" /><span>{x.label}</span></a>)}
      {cats.map((c) => <a key={c.id} className="app-icon" href={'#/c/' + c.id} onClick={() => haptic.tap()}><img src={c.icon} alt="" loading="lazy" /><span>{title(c)}</span></a>)}
      {!shop.data && [1, 2, 3].map((i) => <span key={i} className="app-icon"><span className="skeleton" style={{ width: 64, height: 64, borderRadius: 18 }} /></span>)}
    </div>
  </section>;
}

/* ---------- главная: быстрая покупка (как блок Playerok) ---------- */
type StarsCatalog = { stars: { packages: { units: number; price: number }[] }; steam: { presets: { units: number; price: number }[] } };

export function QuickBuy() {
  const { t, me } = useApp();
  const shop = useShop();
  const services = useQuery<StarsCatalog>('/catalog');
  const title = useTitle();
  const packCats = (shop.data?.categories ?? []).filter((c) => c.layout === 'packages');
  const tabs = [{ id: 'stars', icon: '/catalog/icons/telegram.webp' }, { id: 'steam', icon: '/catalog/icons/steam.webp' }, ...packCats.map((c) => ({ id: c.id, icon: c.icon }))];
  const [tab, setTab] = useStored('qb-tab', 'stars');
  const [inputs, setInputs] = useStored<Record<string, string>>('qb-inputs', {});
  const input = inputs[tab] ?? '';
  const setInput = (v: string) => setInputs((prev) => ({ ...prev, [tab]: v }));
  // Пароль — только в памяти (не в sessionStorage): свернули приложение — вводится заново.
  const [secret, setSecret] = useState('');
  const [consent, setConsent] = useState(false);
  const rec: Recipient = { value: input, secret, consent };
  const setRec = (r: Recipient) => { setInput(r.value); setSecret(r.secret); setConsent(r.consent); };
  const [pick, setPick] = useState<number | null>(null);
  const [touched, setTouched] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { setPick(null); setTouched(false); }, [tab]);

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
  const valid = recipientValid(type, rec);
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
      <RecipientInput type={type} label={isLogin(type) ? undefined : label} hint={cat?.input_hint} value={rec} onChange={setRec} touched={touched}
        aside={tab === 'stars' && me.user.username ? <button type="button" className="link-btn" onClick={() => setInput(me.user.username)}>{t.forMe}</button> : undefined} />
      <div className="options">{options.map((o) =>
        <button key={o.key} type="button" className="option" aria-pressed={o.key === chosen?.key} onClick={() => { haptic.tap(); setPick(o.key); }}>
          <b>{o.label}</b>{o.sub && <small>{o.sub}</small>}<small>{tjs(o.price)}</small>
        </button>)}
      </div>
      {chosen && <>
        <div className="card-row"><span className="t-sub">{t.toPay}</span><Price price={chosen.price} was={chosen.was} big /></div>
        <Button onClick={() => { setTouched(true); if (valid) setOpen(true); else haptic.error(); }}>{fill(t.buyFor, { price: tjs(chosen.price) })}</Button>
      </>}
    </Card>
    {open && chosen && <Checkout price={chosen.price} title={name} onClose={() => setOpen(false)}
      what={`${name} · ${typeof chosen.label === 'string' ? chosen.label : num(chosen.units)}`}
      recipientText={recipientShown(type, rec)} login={isLogin(type)}
      body={chosen.productId ? { kind: 'product', productId: chosen.productId, ...recipientPayload(type, rec) } : { kind: tab, units: chosen.units, recipient: clean(type, input) }} />}
  </section>;
}

/* ---------- страница категории ---------- */
export function CategoryScreen({ id }: { id: string }) {
  const { t } = useApp();
  const shop = useShop();
  const title = useTitle();
  if (shop.error && !shop.data) return <Screen back="" tabs={false}><ErrorState error={shop.error} retry={shop.reload} /></Screen>;
  if (!shop.data) return <Screen back="" tabs={false}><Skeleton height={80} /><Skeleton height={400} /></Screen>;
  const cat = shop.data.categories.find((c) => c.id === id);
  const items = shop.data.products.filter((p) => p.category_id === id);
  if (!cat) return <Screen back="" tabs={false}><Empty icon="bag" title={t.catalogEmpty} /></Screen>;
  return <Screen back="" tabs={false}>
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
  const [input, setInput] = useStored('cat-input-' + cat.id, '');
  const [secret, setSecret] = useState('');
  const [consent, setConsent] = useState(false);
  const rec: Recipient = { value: input, secret, consent };
  const setRec = (r: Recipient) => { setInput(r.value); setSecret(r.secret); setConsent(r.consent); };
  const [touched, setTouched] = useState(false);
  const [open, setOpen] = useState(false);
  const visible = items.filter((i) => i.region === region);
  const sections = grouped ? [...new Set(visible.map((i) => i.section ?? ''))] : [''];
  const grid = (list: ShopItem[]) => <div className="pack-grid">{list.map((p) =>
      <button key={p.id} type="button" className="pack" aria-pressed={p.id === pick} onClick={() => { haptic.tap(); setPick(p.id); }}>
        <img src={p.image} alt="" loading="lazy" />
        <span className="pack-body"><b>{p.units ? num(p.units) : title(p)}</b><Price price={p.price} was={p.compare_at} /></span>
      </button>)}
    </div>;
  const chosen = visible.find((i) => i.id === pick) ?? null;
  const valid = recipientValid(cat.input_type, rec);
  return <>
    {regions.length > 1 && <div className="chips">{regions.map((r) => <button key={r} type="button" className="chip" aria-pressed={r === region} onClick={() => { setRegion(r); setPick(null); }}>{r || t.all}</button>)}</div>}
    {grouped ? sections.map((sec) => <section key={sec} className="group">{sec && <div className="group-header t-caps">{sec}</div>}{grid(visible.filter((i) => (i.section ?? '') === sec))}</section>) : grid(visible)}
    <div className="buy-bar">
      <Card tight>
        <RecipientInput type={cat.input_type} label={isLogin(cat.input_type) ? undefined : cat.input_label} hint={cat.input_hint} value={rec} onChange={setRec} touched={touched} />
        <Button disabled={!chosen} onClick={() => { setTouched(true); if (valid && chosen) setOpen(true); else haptic.error(); }}>
          {chosen ? fill(t.buyFor, { price: tjs(chosen.price) }) : t.choosePackage}</Button>
      </Card>
    </div>
    {open && chosen && <Checkout price={chosen.price} title={title(cat)} onClose={() => setOpen(false)}
      what={`${title(cat)} · ${chosen.units ? num(chosen.units) : title(chosen)}${chosen.region ? ' · ' + chosen.region : ''}`}
      recipientText={recipientShown(cat.input_type, rec)} login={isLogin(cat.input_type)}
      body={{ kind: 'product', productId: chosen.id, ...recipientPayload(cat.input_type, rec) }} />}
  </>;
}

/* ---------- карточка товара (машина CPM2, NFT-подарок) ---------- */
type ProductFull = Omit<ShopItem, 'image' | 'category_id'> & { category: Category; description: string; description_tj: string; images: string[] };

/** Простой безопасный формат описания: абзацы, **жирный**, строки «•/-». Без HTML. */
function Rich({ text }: { text: string }) {
  return <div className="rich">{text.split('\n').map((line, i) => {
    if (!line.trim()) return <br key={i} />;
    const parts = line.replace(/^\s*[-•]\s*/, '• ').split(/\*\*(.+?)\*\*/g);
    return <p key={i}>{parts.map((part, j) => j % 2 ? <b key={j}>{part}</b> : <Fragment key={j}>{part}</Fragment>)}</p>;
  })}</div>;
}

export function ProductScreen({ id }: { id: number }) {
  const { t, lang } = useApp();
  const data = useQuery<ProductFull>('/shop/products/' + id);
  const [input, setInput] = useStored('product-input-' + id, '');
  const [secret, setSecret] = useState('');
  const [consent, setConsent] = useState(false);
  const rec: Recipient = { value: input, secret, consent };
  const setRec = (r: Recipient) => { setInput(r.value); setSecret(r.secret); setConsent(r.consent); };
  const [touched, setTouched] = useState(false);
  const [open, setOpen] = useState(false);
  const [slide, setSlide] = useState(0);
  const title = useTitle();
  const track = useRef<HTMLDivElement>(null);
  if (data.error && !data.data) return <Screen back="" tabs={false}>{data.error.status === 404 ? <Empty icon="bag" title={t.soldOut} action={<Button small href="#/">{t.toShop}</Button>} /> : <ErrorState error={data.error} retry={data.reload} />}</Screen>;
  if (!data.data) return <Screen back="" tabs={false}><Skeleton height={340} /><Skeleton height={200} /></Screen>;
  const p = data.data, cat = p.category;
  const valid = recipientValid(cat.input_type, rec);
  const desc = lang === 'tj' && p.description_tj ? p.description_tj : p.description;
  return <Screen back={'c/' + cat.id} tabs={false}>
    <div className="gallery">
      <div className="gallery-track" ref={track} onScroll={(e) => setSlide(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))}>
        {p.images.map((src, i) => <img key={src} src={src} alt="" loading={i ? 'lazy' : 'eager'} />)}
      </div>
      {p.images.length > 1 && <div className="dots">{p.images.map((src, i) => <i key={src} className={i === slide ? 'on' : ''} />)}</div>}
    </div>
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
    <Card tight>
      <RecipientInput type={cat.input_type} label={isLogin(cat.input_type) ? undefined : cat.input_label} hint={cat.input_hint} value={rec} onChange={setRec} touched={touched} />
      <Button onClick={() => { setTouched(true); if (valid) setOpen(true); else haptic.error(); }}>{fill(t.buyFor, { price: tjs(p.price) })}</Button>
    </Card>
    {open && <Checkout price={p.price} title={title(cat)} onClose={() => setOpen(false)} what={title(p)}
      recipientText={recipientShown(cat.input_type, rec)} login={isLogin(cat.input_type)}
      body={{ kind: 'product', productId: p.id, ...recipientPayload(cat.input_type, rec) }} />}
  </Screen>;
}
