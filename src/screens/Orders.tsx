import { useEffect, useState } from 'react';
import { fill } from '../i18n';
import { ReviewSheet, Stars } from './Trust';
import { date, tjs } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { haptic, openLink } from '../lib/telegram';
import { api } from '../lib/api';
import { RecipientInput, emptyRecipient, recipientPayload, recipientValid, type InputType, type Recipient } from './Catalog';
import { Battery, Button, Card, CopyButton, Empty, ErrorState, Group, Icon, Notice, Row, Screen, Skeleton, Status, Tile, errorText, useApp } from '../ui';

export type Order = { id: number; kind: 'stars' | 'premium' | 'steam' | 'product'; units: number; recipient: string; title: string; price: number; fee?: number; fee_coins?: number; status: 'paid' | 'processing' | 'done' | 'cancelled'; cancel_reason: string; created_at: string; updated_at: string; icon?: string | null; delivery?: string; redeem_url?: string | null; product_id?: number | null; my_rating?: number | null; input_type?: string | null; code_needed?: boolean; code_sent?: boolean;
  fix_needed?: boolean; fix_reason?: string; fix_deadline?: string | null; fix_sent?: boolean; handoff?: boolean; ready_at?: string | null };

export const kindTile = (kind: Order['kind'], icon?: string | null) => kind === 'product' ? <img className="tile" src={icon || '/catalog/icons/telegram.webp'} alt="" style={{ objectFit: 'cover' }} /> : kind === 'stars' ? <Tile icon="star" tone="star" /> : kind === 'premium' ? <Tile icon="diamond" tone="premium" /> : <Tile img="/icons/steam.svg" tone="steam" />;

export function Orders() {
  const { t, lang } = useApp();
  const orders = useQuery<Order[]>('/orders');
  if (orders.error && !orders.data) return <Screen title={t.myOrders}><ErrorState error={orders.error} retry={orders.reload} /></Screen>;
  if (!orders.data) return <Screen title={t.myOrders}><Skeleton height={240} /></Screen>;
  return <Screen title={t.myOrders}>
    {orders.data.length
      ? <Group>{orders.data.map((o) => <Row key={o.id} href={'#/order/' + o.id} icon={kindTile(o.kind, o.icon)}
          title={o.title} sub={<>{fill(t.orderNo, { id: o.id })} · {date(o.created_at, lang)}</>}
          trailing={<span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}><b className="num" style={{ fontWeight: 600 }}>{tjs(o.price)}</b>{o.fix_needed ? <Status tone="warning" label={t.fixStatus} /> : <Status status={o.status} />}</span>} />)}
        </Group>
      : <Empty icon="bag" title={t.noOrders} text={t.noOrdersHint} action={<Button small href="#/">{t.toShop}</Button>} />}
  </Screen>;
}

export function OrderDetail({ id }: { id: number }) {
  const { t, lang } = useApp();
  const [rate, setRate] = useState(false);
  const order = useQuery<Order>('/orders/' + id, { poll: 15000 });
  const o = order.data;
  if (order.error && !o) return <Screen back="orders" tabs={false}><ErrorState error={order.error} retry={order.reload} /></Screen>;
  if (!o) return <Screen back="orders" tabs={false}><Skeleton height={260} /></Screen>;
  const text = { paid: t.orderPaidText, processing: t.orderProcessingText, done: t.orderDoneText, cancelled: t.orderCancelledText }[o.status];
  const steps: Order['status'][] = ['paid', 'processing', 'done'];
  const reached = o.status === 'cancelled' ? 0 : steps.indexOf(o.status);
  return <Screen title={fill(t.orderNo, { id: o.id })} back="orders" tabs={false}>
    <Card>
      <div className="card-row" style={{ justifyContent: 'flex-start' }}>
        {kindTile(o.kind, o.icon)}
        <div style={{ flex: 1 }}><div className="t-headline">{o.title}</div><div className="t-foot">{date(o.created_at, lang)}</div></div>
        <Status status={o.status} />
      </div>
      <span className="t-sub">{text}</span>
      {o.status !== 'cancelled' && <div style={{ display: 'flex', gap: 6 }}>{steps.map((s, i) =>
        <span key={s} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= reached ? (o.status === 'done' ? 'var(--success)' : 'var(--accent)') : 'var(--fill)' }} />)}</div>}
    </Card>
    {o.fix_needed && <FixData order={o} done={order.reload} />}
    {o.fix_sent && !o.fix_needed && ['paid', 'processing'].includes(o.status) && !o.code_needed && <Notice icon="check">{t.fixSent}</Notice>}
    {o.code_needed && <LoginCode order={o} done={order.reload} />}
    {o.handoff && !o.fix_needed && ['paid', 'processing'].includes(o.status) && <InGameReady order={o} done={order.reload} />}
    {!o.code_needed && !o.fix_needed && (o.input_type === 'tg_login' || o.input_type === 'tiktok_login') && ['paid', 'processing'].includes(o.status) &&
      <Notice icon="shield">{o.code_sent ? t.codeSent : t.loginWaiting}</Notice>}
    {o.delivery && <Card tight>
      <span className="t-caps">{t.yourCode}</span>
      <div className="delivery-box"><code>{o.delivery}</code><CopyButton text={o.delivery} /></div>
      {o.redeem_url && <Button variant="secondary" icon={<Icon name="external" />} onClick={() => openLink(o.redeem_url!)}>{t.redeem}</Button>}
    </Card>}
    <Group>
      {o.recipient && <Row title={t.recipient} value={o.kind === 'steam' || o.kind === 'product' ? o.recipient : '@' + o.recipient} />}
      <Row title={t.price} value={tjs(o.price)} strong={!o.fee} />
      {!!o.fee && <Row title={t.feeTitle} value={o.fee_coins
        ? <span className="battery-paid"><Battery level={1} size={16} />{t.feeByBattery}</span> : tjs(o.fee)} />}
      {o.cancel_reason && <Row title={t.reason} value={o.cancel_reason} />}
    </Group>
    {o.status === 'done' && (o.my_rating
      ? <Group><Row title={t.yourRating} trailing={<Stars value={o.my_rating} />} /></Group>
      : <Button variant="secondary" icon={<Icon name="star" />} onClick={() => setRate(true)}>{t.rateOrder}</Button>)}
    <Button variant="secondary" icon={<Icon name="support" />} href="#/support">{t.writeSupport}</Button>
    {rate && <ReviewSheet order={o} onClose={(sent) => { setRate(false); if (sent) void order.reload(); }} />}
  </Screen>;
}

/** Тип поля получателя по заказу: у товаров — из категории, у Stars/Premium — @username, у Steam — логин. */
const orderInputType = (o: Order): InputType => (o.kind === 'product' ? (o.input_type as InputType) || 'none' : o.kind === 'steam' ? 'steam_login' : 'tg_username');

/** Оператор попросил исправить данные: покупатель вводит их здесь же (тем же полем, что при покупке). */
function FixData({ order, done }: { order: Order; done(): void }) {
  const { t, lang, toast } = useApp();
  const type = orderInputType(order);
  const [r, setR] = useState<Recipient>(emptyRecipient);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const reason = (t as Record<string, string>)['fix_' + order.fix_reason] ?? order.fix_reason ?? '';
  async function send() {
    setTouched(true);
    if (!recipientValid(type, r)) { haptic.error(); return; }
    setBusy(true);
    try { await api(`/orders/${order.id}/fix`, { body: recipientPayload(type, r) }); haptic.ok(); toast(t.fixSent); done(); }
    catch (error) { haptic.error(); toast(errorText(t, error), 'error'); }
    finally { setBusy(false); }
  }
  return <Card>
    <div className="card-row" style={{ justifyContent: 'flex-start' }}>
      <Tile icon="alert" tone="orange" size="lg" />
      <div style={{ flex: 1 }}><div className="t-headline">{t.fixTitle}</div><div className="t-foot">{fill(t.fixText, { reason })}</div></div>
    </div>
    <RecipientInput type={type} touched={touched} value={r} onChange={setR} />
    {order.fix_deadline && <span className="t-foot">{fill(t.fixDeadline, { time: date(order.fix_deadline, lang) })}</span>}
    <Button busy={busy} onClick={send}>{t.fixSend}</Button>
  </Card>;
}

const READY_COOLDOWN = 5 * 60;

/**
 * Выдача прямо в игре (CPM2): покупатель заходит в игру и жмёт «Я в игре, готов» — оператор сразу получает уведомление с ID.
 * После нажатия — «Оператор уведомлён», через 5 минут можно напомнить ещё раз (сервер не даст чаще).
 */
function InGameReady({ order, done }: { order: Order; done(): void }) {
  const { t, toast } = useApp();
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const left = order.ready_at ? Math.max(0, READY_COOLDOWN - Math.floor((now - new Date(order.ready_at).getTime()) / 1000)) : 0;
  useEffect(() => {
    if (!left) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [left > 0]);   // eslint-disable-line react-hooks/exhaustive-deps
  async function ready() {
    setBusy(true);
    try { await api(`/orders/${order.id}/ready`, { body: {} }); haptic.ok(); toast(t.readySent); done(); }
    catch (error) {
      const e = error as { code?: string; data?: { wait?: number } };
      if (e.code === 'ready_cooldown') { toast(fill(t.readyWait, { time: clock(e.data?.wait ?? 60) }), 'error'); done(); }
      else { haptic.error(); toast(errorText(t, error), 'error'); }
    } finally { setBusy(false); }
  }
  const time = order.ready_at ? new Date(order.ready_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
  return <Card>
    <div className="card-row" style={{ justifyContent: 'flex-start' }}>
      <Tile icon="gamepad" tone={order.ready_at ? 'green' : 'blue'} size="lg" />
      <div style={{ flex: 1 }}>
        <div className="t-headline">{order.ready_at ? t.readyDoneTitle : t.readyTitle}</div>
        <div className="t-foot">{order.ready_at ? fill(t.readyDoneText, { time }) : t.readyText}</div>
      </div>
    </div>
    {!order.ready_at && <ol className="steps t-sub" style={{ margin: 0, padding: 0, listStyle: 'none', color: 'var(--text)' }}>
      <li className="step">{t.readyStep1}</li><li className="step">{fill(t.readyStep2, { id: order.recipient })}</li><li className="step">{t.readyStep3}</li>
    </ol>}
    <Button variant={order.ready_at ? 'secondary' : 'primary'} busy={busy} disabled={left > 0} icon={<Icon name="gamepad" />} onClick={ready}>
      {left > 0 ? fill(t.readyAgainIn, { time: clock(left) }) : order.ready_at ? t.readyAgain : t.readyButton}</Button>
  </Card>;
}
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** Код входа (товары «через вход»): оператор запросил — покупатель вводит здесь, а не в переписке. */
function LoginCode({ order, done }: { order: Order; done(): void }) {
  const { t, toast } = useApp();
  const [code, setCode] = useState('');
  const app = order.input_type === 'tg_login' ? 'Telegram' : 'TikTok';
  async function send() {
    try { await api(`/orders/${order.id}/code`, { body: { code } }); haptic.ok(); setCode(''); toast(t.codeSent); done(); }
    catch (error) { haptic.error(); toast((error as { code?: string }).code === 'code' ? t.errCode : errorText(t, error), 'error'); }
  }
  return <Card>
    <div className="card-row" style={{ justifyContent: 'flex-start' }}>
      <Tile icon="shield" tone="orange" size="lg" />
      <div style={{ flex: 1 }}><div className="t-headline">{t.codeTitle}</div><div className="t-foot">{fill(t.codeText, { app })}</div></div>
    </div>
    <label className="field"><span className="field-box">
      <input className="otp-input" value={code} inputMode="text" autoComplete="one-time-code" maxLength={12} autoFocus placeholder={t.codePh}
        onChange={(e) => setCode(e.target.value.replace(/[^A-Za-z0-9]/g, '').slice(0, 12))} onKeyDown={(e) => { if (e.key === 'Enter' && code.length >= 4) void send(); }} />
    </span></label>
    <Button disabled={code.length < 4} onClick={send}>{t.sendCode}</Button>
  </Card>;
}
