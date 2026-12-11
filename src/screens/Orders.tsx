import { useState } from 'react';
import { fill } from '../i18n';
import { ReviewSheet, Stars } from './Trust';
import { date, tjs } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { openLink } from '../lib/telegram';
import { Button, Card, CopyButton, Empty, ErrorState, Group, Icon, Row, Screen, Skeleton, Status, Tile, useApp } from '../ui';

export type Order = { id: number; kind: 'stars' | 'premium' | 'steam' | 'product'; units: number; recipient: string; title: string; price: number; status: 'paid' | 'processing' | 'done' | 'cancelled'; cancel_reason: string; created_at: string; updated_at: string; icon?: string | null; delivery?: string; redeem_url?: string | null; product_id?: number | null; my_rating?: number | null };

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
          trailing={<span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}><b className="num" style={{ fontWeight: 600 }}>{tjs(o.price)}</b><Status status={o.status} /></span>} />)}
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
    {o.delivery && <Card tight>
      <span className="t-caps">{t.yourCode}</span>
      <div className="delivery-box"><code>{o.delivery}</code><CopyButton text={o.delivery} /></div>
      {o.redeem_url && <Button variant="secondary" icon={<Icon name="external" />} onClick={() => openLink(o.redeem_url!)}>{t.redeem}</Button>}
    </Card>}
    <Group>
      {o.recipient && <Row title={t.recipient} value={o.kind === 'steam' || o.kind === 'product' ? o.recipient : '@' + o.recipient} />}
      <Row title={t.price} value={tjs(o.price)} strong />
      {o.cancel_reason && <Row title={t.reason} value={o.cancel_reason} />}
    </Group>
    {o.status === 'done' && (o.my_rating
      ? <Group><Row title={t.yourRating} trailing={<Stars value={o.my_rating} />} /></Group>
      : <Button variant="secondary" icon={<Icon name="star" />} onClick={() => setRate(true)}>{t.rateOrder}</Button>)}
    <Button variant="secondary" icon={<Icon name="support" />} href="#/support">{t.writeSupport}</Button>
    {rate && <ReviewSheet order={o} onClose={(sent) => { setRate(false); if (sent) void order.reload(); }} />}
  </Screen>;
}
