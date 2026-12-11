import { useEffect, useMemo, useState } from 'react';
import { api, ApiError, newKey } from '../lib/api';
import { fill } from '../i18n';
import { moneyInput, num, rub, tjs } from '../lib/format';
import { go, invalidate, useQuery, useStored } from '../lib/hooks';
import { haptic } from '../lib/telegram';
import { Button, Card, Chips, ErrorState, Field, Icon, Notice, Screen, Segmented, Sheet, Skeleton, errorText, useApp } from '../ui';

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

  const units = kind === 'stars' ? (/^\d{1,7}$/.test(starsText) ? Number(starsText) : null)
    : kind === 'premium' ? months : (/^\d{1,6}$/.test(rubText) ? Number(rubText) : null);
  const c = catalog.data;
  const inRange = !!units && !!c && (kind === 'stars' ? units >= c.stars.min && units <= c.stars.max
    : kind === 'steam' ? units >= c.steam.minRub && units <= c.steam.maxRub : true);
  const price = usePrice(kind, inRange ? units : null, c);
  const recipientValid = kind === 'steam' ? steamOk(recipient) : usernameOk(recipient);
  const ready = recipientValid && inRange && price !== null;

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
      {kind === 'steam'
        ? <Field label={t.steamLogin} prefix={<img src="/icons/steam.svg" alt="" />} value={recipient} onChange={setRecipient}
            placeholder={t.steamLoginPh} error={touched && !recipientValid && t.steamLoginError} />
        : <Field label={t.username} prefix={<Icon name="at" />} value={recipient} onChange={setRecipient} placeholder={t.usernamePh}
            aside={myName && <button type="button" className="link-btn" onClick={() => setRecipient(myName)}>{t.forMe} <b>@{myName}</b></button>}
            error={touched && !recipientValid && t.usernameError} />}

      {kind === 'stars' && <>
        <Field label={t.starsAmount} prefix={<span style={{ color: 'var(--star)', display: 'flex' }}><Icon name="star" /></span>} inputMode="numeric"
          value={starsText} onChange={(v) => setStarsText(v.replace(/\D/g, '').slice(0, 7))}
          hint={fill(t.starsRange, { min: num(c.stars.min), max: num(c.stars.max) })}
          error={!!units && !inRange && fill(t.starsRange, { min: num(c.stars.min), max: num(c.stars.max) })} />
        <Chips value={units} options={c.stars.packages.map((p) => p.units)} onChange={(n) => setStarsText(String(n))} format={num} />
      </>}

      {kind === 'premium' && <div className="field">
        <span className="field-label t-caps">{t.term}</span>
        <div className="options">{c.premium.packages.map((p) =>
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

      <div className="card-row" style={{ paddingTop: 4 }}>
        <span className="t-sub">{t.toPay}</span>
        <span className="t-title num">{price !== null ? tjs(price) : inRange ? '…' : '—'}</span>
      </div>
      <Button disabled={!inRange || price === null} onClick={() => { setTouched(true); if (ready) setConfirm(true); else haptic.error(); }}>
        {price !== null ? fill(t.buyFor, { price: tjs(price) }) : t.calculating}
      </Button>
    </Card>

    {confirm && ready && <Confirm kind={kind} units={units!} recipient={recipient.trim().replace(/^@/, '')} price={price!} title={title}
      onClose={() => setConfirm(false)} />}
  </Screen>;
}

function Confirm({ kind, units, recipient, price: initialPrice, title, onClose }: { kind: Kind; units: number; recipient: string; price: number; title: string; onClose(): void }) {
  const { t, me, reloadMe, toast } = useApp();
  const [price, setPrice] = useState(initialPrice);
  // Ключ запроса живёт в sessionStorage: если приложение свернули во время оплаты и нажали снова — дубля не будет.
  const [pending, setPending] = useStored('order-key', { sig: '', key: '' });
  const missing = Math.max(0, price - me.balance);
  const what = kind === 'stars' ? `${num(units)} Stars` : kind === 'premium' ? `Premium · ${units} ${t.months}` : `Steam · ${rub(units)}`;

  async function pay() {
    const sig = `${kind}|${units}|${recipient}`;
    const requestKey = pending.sig === sig ? pending.key : newKey();
    setPending({ sig, key: requestKey });
    try {
      const result = await api<{ order: { id: number } }>('/orders', { body: { kind, units, recipient, requestKey, expectedPrice: price } });
      setPending({ sig: '', key: '' });
      invalidate('/orders', '/wallet');
      reloadMe();
      toast(t.orderCreated);
      go('order/' + result.order.id, true);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'price') { setPrice(error.data.price as number); toast(fill(t.priceChanged, { price: tjs(error.data.price as number) }), 'error'); return; }
      if (error instanceof ApiError && error.code === 'balance') { reloadMe(); return; }
      toast(errorText(t, error), 'error');
    }
  }

  return <Sheet title={t.confirmTitle} onClose={onClose}>
    <div className="card">
      <div className="summary">
        <div className="line"><span className="muted">{t.product}</span><span>{what}</span></div>
        <div className="line"><span className="muted">{t.recipient}</span><span>{kind === 'steam' ? recipient : '@' + recipient}</span></div>
        <div className="line"><span className="muted">{t.balance}</span><span>{tjs(me.balance)}</span></div>
        <div className="line total"><span>{t.price}</span><span>{tjs(price)}</span></div>
        {!missing && <div className="line"><span className="muted">{t.balanceAfter}</span><span>{tjs(me.balance - price)}</span></div>}
      </div>
    </div>
    {missing > 0
      ? <>
        <Notice icon="wallet" tone="warning">{fill(t.notEnough, { amount: tjs(missing) })}</Notice>
        <Button onClick={() => { onClose(); go('wallet/topup?amount=' + moneyInput(Math.max(missing, 100))); }}>{fill(t.topUpBy, { amount: tjs(Math.max(missing, 100)) })}</Button>
      </>
      : <Button onClick={pay}>{fill(t.pay, { price: tjs(price) })}</Button>}
    <span className="t-foot" style={{ textAlign: 'center' }}>{title}</span>
  </Sheet>;
}
