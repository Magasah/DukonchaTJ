import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { Checkout } from './Checkout';
import { BuyFlow, PREMIUM_LOGIN, recipientPayload, useShop } from './Catalog';
import { fill } from '../i18n';
import { num, rub, tjs } from '../lib/format';
import { go, useQuery, useStored } from '../lib/hooks';
import { haptic } from '../lib/telegram';
import { Button, Card, Chips, ErrorState, Field, Icon, Screen, Segmented, Skeleton, useApp } from '../ui';

type Kind = 'stars' | 'premium' | 'steam';
type Catalog = {
  version: number;
  stars: { min: number; max: number; packages: { units: number; price: number }[] };
  premium: { packages: { units: number; price: number }[] };
  steam: { minRub: number; maxRub: number; presets: { units: number; price: number }[] };
};

const usernameOk = (v: string) => /^@?[A-Za-z][A-Za-z0-9_]{3,31}$/.test(v.trim());
const steamOk = (v: string) => /^[A-Za-z0-9_.-]{2,64}$/.test(v.trim());

/** Живая цена с сервера (для произвольного количества). Пакеты берём из каталога сразу. */
function usePrice(kind: Kind, units: number | null, catalog?: Catalog) {
  const known = useMemo(() => {
    if (!catalog || !units) return undefined;
    const list = kind === 'steam' ? catalog.steam.presets : catalog[kind].packages;
    return list.find((p) => p.units === units)?.price;
  }, [catalog, kind, units]);
  const [price, setPrice] = useState<number | null>(known ?? null);
  useEffect(() => {
    if (known !== undefined) { setPrice(known); return; }
    setPrice(null);
    if (!units) return;
    let live = true;
    const timer = setTimeout(() => {
      api<{ price: number }>('/quote', { body: { kind, units } }).then((r) => live && setPrice(r.price)).catch(() => live && setPrice(null));
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [kind, units, known]);
  return price;
}

export function Buy({ kind }: { kind: Kind }) {
  const { t, me } = useApp();
  const catalog = useQuery<Catalog>('/catalog');
  const [recipient, setRecipient] = useStored(kind === 'steam' ? 'steam-login' : 'tg-recipient', '');
  const [starsText, setStarsText] = useStored('stars-units', '100');
  const [months, setMonths] = useStored<number>('premium-months', 3);
  const [rubText, setRubText] = useStored('steam-rub', '1000');
  const [touched, setTouched] = useState(false);
  const [confirm, setConfirm] = useState(false);
  // Premium на 1 месяц продаётся только через вход — это товар каталога, показываем его здесь же первым вариантом срока.
  const shop = useShop();
  const loginCat = shop.data?.categories.find((x) => x.id === PREMIUM_LOGIN);
  const oneMonth = loginCat ? shop.data!.products.find((p) => p.category_id === PREMIUM_LOGIN) : undefined;
  const viaLogin = kind === 'premium' && months === 1 && !!oneMonth;
  useEffect(() => { if (shop.data && !oneMonth && months === 1) setMonths(3); }, [shop.data, oneMonth, months, setMonths]);

  const units = kind === 'stars' ? (/^\d{1,7}$/.test(starsText) ? Number(starsText) : null)
    : kind === 'premium' ? months : (/^\d{1,6}$/.test(rubText) ? Number(rubText) : null);
  const c = catalog.data;
  const inRange = !!units && !!c && (kind === 'stars' ? units >= c.stars.min && units <= c.stars.max
    : kind === 'steam' ? units >= c.steam.minRub && units <= c.steam.maxRub : true);
  const catalogPrice = usePrice(kind, inRange && !(kind === 'premium' && months === 1) ? units : null, c);
  const price = viaLogin ? oneMonth!.price : catalogPrice;
  const recipientValid = kind === 'steam' ? steamOk(recipient) : usernameOk(recipient);
  const ready = (viaLogin || recipientValid) && inRange && price !== null;

  if (catalog.error && !c) return <Screen back="" tabs={false}><ErrorState error={catalog.error} retry={catalog.reload} /></Screen>;
  if (!c) return <Screen back="" tabs={false}><Skeleton height={60} /><Skeleton height={320} /></Screen>;

  const title = kind === 'stars' ? t.buyStars : kind === 'premium' ? t.buyPremium : t.buySteam;
  const lead = kind === 'stars' ? t.starsLead : kind === 'premium' ? t.premiumLead : t.steamLead;
  const myName = me.user.username;

  return <Screen back="" tabs={false}>
    {kind !== 'steam' && <Segmented value={kind} onChange={(v) => go(v, true)} options={[
      { value: 'stars', label: <><Icon name="star" />{t.stars}</> }, { value: 'premium', label: <><Icon name="diamond" />{t.premium}</> }]} />}
    <div>
      <h1 className="t-large" style={{ fontSize: 28, lineHeight: '34px' }}>{title}</h1>
      <p className="t-sub" style={{ margin: '6px 0 0' }}>{lead}</p>
    </div>

    <Card>
      {kind === 'stars' && <>
        <Field label={t.starsAmount} prefix={<span style={{ color: 'var(--star)', display: 'flex' }}><Icon name="star" /></span>} inputMode="numeric"
          value={starsText} onChange={(v) => setStarsText(v.replace(/\D/g, '').slice(0, 7))}
          hint={fill(t.starsRange, { min: num(c.stars.min), max: num(c.stars.max) })}
          error={!!units && !inRange && fill(t.starsRange, { min: num(c.stars.min), max: num(c.stars.max) })} />
        <Chips value={units} options={c.stars.packages.map((p) => p.units)} onChange={(n) => setStarsText(String(n))} format={num} />
      </>}

      {kind === 'premium' && <div className="field">
        <span className="field-label t-caps">{t.term}</span>
        <div className="options">
          {oneMonth && <button type="button" className="option" aria-pressed={months === 1} onClick={() => { haptic.tap(); setMonths(1); }}>
            <b>1 {t.months}</b><small>{t.viaLogin}</small><small>{tjs(oneMonth.price)}</small>
          </button>}
          {c.premium.packages.map((p) =>
          <button key={p.units} type="button" className="option" aria-pressed={months === p.units} onClick={() => { haptic.tap(); setMonths(p.units); }}>
            <b>{p.units} {t.months}</b><small>{tjs(p.price)}</small>
          </button>)}
        </div>
      </div>}

      {kind === 'steam' && <>
        <Field label={t.steamAmount} prefix={<Icon name="ruble" />} inputMode="numeric" value={rubText}
          onChange={(v) => setRubText(v.replace(/\D/g, '').slice(0, 6))}
          aside={<span className="t-foot">{fill(t.steamRange, { min: num(c.steam.minRub), max: num(c.steam.maxRub) })}</span>}
          error={!!units && !inRange && fill(t.steamRange, { min: num(c.steam.minRub), max: num(c.steam.maxRub) })} />
        <Chips value={units} options={c.steam.presets.map((p) => p.units)} onChange={(n) => setRubText(String(n))} format={rub} />
        <div className="pay-box">
          <div className="card-row"><span className="t-sub">{t.steamArrives}</span><b className="num">{units && inRange ? rub(units) : '—'}</b></div>
          <span className="t-foot">{t.steamNote}</span>
        </div>
      </>}

      {viaLogin ? <span className="t-foot">{t.premiumLoginNote}</span> : kind === 'steam'
        ? <Field label={t.steamLogin} prefix={<img src="/icons/steam.svg" alt="" />} value={recipient} onChange={setRecipient}
            placeholder={t.steamLoginPh} error={touched && !recipientValid && t.steamLoginError} />
        : <Field label={t.username} prefix={<Icon name="at" />} value={recipient} onChange={setRecipient} placeholder={t.usernamePh}
            aside={myName && <button type="button" className="link-btn" onClick={() => setRecipient(myName)}>{t.forMe} <b>@{myName}</b></button>}
            error={touched && !recipientValid && t.usernameError} />}

      <div className="card-row" style={{ paddingTop: 4 }}>
        <span className="t-sub">{t.toPay}</span>
        <span className="t-title num">{price !== null ? tjs(price) : inRange ? '…' : '—'}</span>
      </div>
      <Button disabled={!inRange || price === null} onClick={() => { setTouched(true); if (ready) setConfirm(true); else haptic.error(); }}>
        {price !== null ? fill(t.buyFor, { price: tjs(price) }) : t.calculating}
      </Button>
    </Card>

    {confirm && viaLogin && loginCat && <BuyFlow type={loginCat.input_type} label={loginCat.input_label} hint={loginCat.input_hint} storeKey="premium-login"
      price={oneMonth!.price} title={title} what={`Premium · 1 ${t.months}`} onClose={() => setConfirm(false)}
      body={(r) => ({ kind: 'product', productId: oneMonth!.id, ...recipientPayload(loginCat.input_type, r) })} />}
    {confirm && ready && !viaLogin && <Checkout price={price!} title={title} onClose={() => setConfirm(false)}
      what={kind === 'stars' ? `${num(units!)} Stars` : kind === 'premium' ? `Premium · ${units} ${t.months}` : `Steam · ${rub(units!)}`}
      recipientText={kind === 'steam' ? recipient.trim() : '@' + recipient.trim().replace(/^@/, '')}
      body={{ kind, units, recipient: recipient.trim().replace(/^@/, '') }} />}
  </Screen>;
}

