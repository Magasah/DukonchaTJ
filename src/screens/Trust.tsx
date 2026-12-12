/** Доверие: правила и согласие 18+, футер, рейтинг и отзывы, окно «Оцените покупку». */
import { Fragment, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { date } from '../lib/format';
import { invalidate, useQuery, useStored } from '../lib/hooks';
import { haptic, openLink } from '../lib/telegram';
import { LEGAL_UPDATED, docTitle, fillLegal, legalDocs } from '../legal';
import { Button, Card, Empty, ErrorState, Group, Icon, Row, Screen, Sheet, Skeleton, Tile, errorText, useApp } from '../ui';

export type Contacts = { email: string; telegram: string; channel: string; instagram: string; tiktok: string };
type Reviews = { count: number; avg: number; r5: number; r4: number; r3: number; r2: number; r1: number;
  items: { id: number; rating: number; text: string; title: string; admin_reply: string; created_at: string; name: string; photo_url: string }[] };

/* ---------- текст правил: «## заголовок», «• пункт», **жирный** ---------- */
function inline(text: string): ReactNode[] {
  return text.split(/\*\*(.+?)\*\*/g).map((part, i) => i % 2 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>);
}
export function LegalText({ text }: { text: string }) {
  return <div className="legal">{text.split('\n').map((line, i) => {
    if (!line.trim()) return null;
    if (line.startsWith('## ')) return <h2 key={i} className="t-headline">{line.slice(3)}</h2>;
    if (line.startsWith('• ')) return <p key={i} className="legal-li">{inline(line.slice(2))}</p>;
    return <p key={i}>{inline(line)}</p>;
  })}</div>;
}

export function LegalScreen({ id }: { id: string }) {
  const { t, lang, me } = useApp();
  const vars = { seller: me.app?.seller, contacts: me.app?.contacts };
  const doc = legalDocs.find((d) => d.id === id) ?? legalDocs[0];
  return <Screen title={docTitle(doc, lang)} back="" tabs={false}>
    <Card><LegalText text={fillLegal(lang === 'tj' ? doc.body_tj : lang === 'en' ? doc.body_en : doc.body, vars)} /></Card>
    {lang !== 'ru' && <Card><LegalText text={fillLegal(doc.body, vars)} /></Card>}
    <span className="t-foot" style={{ textAlign: 'center' }}>{t.legalUpdated} {LEGAL_UPDATED}</span>
    <Group>{legalDocs.filter((d) => d.id !== doc.id).map((d) => <Row key={d.id} href={'#/legal/' + d.id} title={docTitle(d, lang)} />)}</Group>
  </Screen>;
}

/* ---------- первый вход: 18+ и согласие ---------- */
export function TermsGate({ version, done }: { version: number; done(): void }) {
  const { t, lang, toast } = useApp();
  const [adult, setAdult] = useStored('terms-adult', false);
  const [agree, setAgree] = useStored('terms-agree', false);
  async function accept() {
    try { await api('/me/terms', { body: { version, adult: true } }); haptic.ok(); done(); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  const check = (on: boolean, set: (v: boolean) => void, children: ReactNode) =>
    <button type="button" className="check-row" aria-pressed={on} onClick={() => { haptic.tap(); set(!on); }}>
      <span className="checkbox">{on && <Icon name="check" size={16} />}</span><span className="t-body">{children}</span>
    </button>;
  return <Screen tabs={false}>
    <div className="full-center" style={{ minHeight: 'auto', paddingBottom: 0 }}>
      <img src="/Dukoncha-logo/avatar-512.png" alt="" style={{ width: 84, height: 84, borderRadius: 24 }} />
      <h1 className="t-title">{t.termsTitle}</h1>
      <p className="t-sub" style={{ margin: 0 }}>{t.termsLead}</p>
    </div>
    <Group>{legalDocs.map((d) => <Row key={d.id} href={'#/legal/' + d.id} icon={<Tile icon={d.id === 'safety' ? 'shield' : 'receipt'} tone={d.id === 'safety' ? 'green' : 'blue'} />} title={docTitle(d, lang)} />)}</Group>
    <Card tight>
      {check(adult, setAdult, <><b>{t.adultCheck}</b><br /><span className="t-foot">{t.adultHint}</span></>)}
      {check(agree, setAgree, t.agreeCheck)}
    </Card>
    <Button disabled={!adult || !agree} onClick={accept}>{t.acceptTerms}</Button>
  </Screen>;
}

/* ---------- рейтинг и гарантии на главной ---------- */
export function Stars({ value, size = 16 }: { value: number; size?: number }) {
  return <span className="stars" style={{ fontSize: size }} aria-label={`${value} / 5`}>
    {[1, 2, 3, 4, 5].map((i) => <span key={i} className={i <= Math.round(value) ? 'on' : ''}>★</span>)}
  </span>;
}

export function TrustBlock() {
  const { t } = useApp();
  const reviews = useQuery<Reviews>('/reviews');
  const r = reviews.data;
  return <Group header={t.whyUs}>
    <Row href="#/reviews" icon={<Tile icon="star" tone="star" />} title={r && r.count ? <><b>{r.avg.toFixed(1).replace('.', ',')}</b> <Stars value={r.avg} size={14} /></> : t.reviewsTitle}
      sub={r && r.count ? `${t.reviewsCount}: ${r.count}` : t.reviewsEmpty} />
    <Row icon={<Tile icon="shield" tone="green" />} title={t.trust1} sub={t.trust1Hint} />
    <Row icon={<Tile icon="refresh" tone="blue" />} title={t.trust2} sub={t.trust2Hint} />
    <Row href="#/legal/safety" icon={<Tile icon="info" tone="indigo" />} title={t.trust3} sub={t.trust3Hint} />
  </Group>;
}

export function ReviewsScreen() {
  const { t, lang } = useApp();
  const data = useQuery<Reviews>('/reviews');
  if (data.error && !data.data) return <Screen title={t.reviewsTitle} back="" tabs={false}><ErrorState error={data.error} retry={data.reload} /></Screen>;
  if (!data.data) return <Screen title={t.reviewsTitle} back="" tabs={false}><Skeleton height={300} /></Screen>;
  const r = data.data;
  const bars = [5, 4, 3, 2, 1].map((n) => ({ n, c: r[`r${n}` as 'r5'] }));
  return <Screen title={t.reviewsTitle} back="" tabs={false}>
    {r.count > 0 && <Card>
      <div className="rating-summary">
        <div><div className="t-money">{r.avg.toFixed(1).replace('.', ',')}</div><Stars value={r.avg} size={18} /><div className="t-foot">{t.reviewsCount}: {r.count}</div></div>
        <div className="rating-bars">{bars.map((b) => <div key={b.n} className="rating-bar"><span className="t-foot">{b.n}</span><i><b style={{ width: `${r.count ? b.c / r.count * 100 : 0}%` }} /></i></div>)}</div>
      </div>
      <span className="t-foot">{t.reviewsReal}</span>
    </Card>}
    {r.items.length ? r.items.map((x) => <Card key={x.id} tight>
      <div className="card-row" style={{ justifyContent: 'flex-start' }}>
        <div className="avatar" style={{ width: 36, height: 36, fontSize: 15 }}>{x.photo_url ? <img src={x.photo_url} alt="" referrerPolicy="no-referrer" /> : (x.name || '?')[0]}</div>
        <div style={{ flex: 1 }}><div className="t-headline">{x.name || t.buyer}</div><div className="t-foot">{date(x.created_at, lang)} · {x.title}</div></div>
        <Stars value={x.rating} size={14} />
      </div>
      {x.text && <span className="t-body">{x.text}</span>}
      {x.admin_reply && <div className="seller-reply"><span className="t-caps">{t.sellerReply}</span><span className="t-sub" style={{ color: 'var(--text)' }}>{x.admin_reply}</span></div>}
    </Card>) : <Empty icon="star" title={t.reviewsEmpty} />}
  </Screen>;
}

/* ---------- окно «Оцените покупку» после выполненного заказа ---------- */
export function ReviewSheet({ order, onClose }: { order: { id: number; title: string; icon?: string | null }; onClose(sent: boolean): void }) {
  const { t, toast } = useApp();
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');
  async function send() {
    try { await api(`/orders/${order.id}/review`, { body: { rating, text } }); invalidate('/reviews', '/orders/' + order.id); toast(t.thanksReview); onClose(true); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function skip() { await api(`/orders/${order.id}/review/skip`, { body: {} }).catch(() => {}); onClose(false); }
  return <Sheet title={t.rateTitle} onClose={skip}>
    <div className="card-row" style={{ justifyContent: 'flex-start' }}>
      {order.icon ? <img className="tile lg" src={order.icon} alt="" style={{ objectFit: 'cover' }} /> : <Tile icon="check" tone="green" size="lg" />}
      <div><div className="t-foot">{t.orderDoneShort}</div><div className="t-headline">{order.title}</div></div>
    </div>
    <div className="star-picker" role="radiogroup">{[1, 2, 3, 4, 5].map((i) =>
      <button key={i} type="button" role="radio" aria-checked={rating === i} aria-label={String(i)} className={i <= rating ? 'on' : ''} onClick={() => { haptic.tap(); setRating(i); }}>★</button>)}
    </div>
    <span className="t-sub" style={{ textAlign: 'center' }}>{rating ? t[`rate${rating}` as 'rate5'] : t.rateHint}</span>
    <textarea className="review-input" rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={t.reviewPlaceholder} />
    <Button disabled={!rating} onClick={send}>{t.sendReview}</Button>
    <Button variant="plain" onClick={skip}>{t.later}</Button>
  </Sheet>;
}

/* ---------- подвал ---------- */
export function Footer({ contacts, seller }: { contacts?: Contacts; seller?: { name: string; inn: string; city: string } }) {
  const { t, lang } = useApp();
  const c = contacts ?? { email: 'mcodetajik@gmail.com', telegram: 'vvewrix', channel: 'https://t.me/DukonchaTJ', instagram: '', tiktok: '' };
  const socials = [[t.channel, c.channel], ['Instagram', c.instagram], ['TikTok', c.tiktok]].filter(([, url]) => url);
  return <footer className="footer">
    <div className="footer-links">{legalDocs.map((d) => <a key={d.id} href={'#/legal/' + d.id}>{docTitle(d, lang)}</a>)}<a href="#/reviews">{t.reviewsTitle}</a><a href="#/support">{t.supportTitle}</a></div>
    <div className="footer-contacts">
      {c.telegram && <button type="button" onClick={() => openLink('https://t.me/' + c.telegram)}><Icon name="chat" size={16} />@{c.telegram}</button>}
      {c.email && <a href={'mailto:' + c.email}><Icon name="at" size={16} />{c.email}</a>}
      {socials.map(([name, url]) => <button key={name} type="button" onClick={() => openLink(url)}><Icon name="external" size={16} />{name}</button>)}
    </div>
    <div className="footer-pay">{['/cards/alif.svg', '/cards/dc_city.svg', '/cards/mastercard.svg'].map((src) => <img key={src} src={src} alt="" />)}<span className="age">18+</span></div>
    {seller?.name && <p className="t-foot">{[seller.name, seller.inn && `ИНН ${seller.inn}`, seller.city].filter(Boolean).join(' · ')}</p>}
    <p className="t-foot">{t.footerNote}</p>
    <p className="t-foot">© 2026 Дӯконча · Dukoncha</p>
  </footer>;
}
