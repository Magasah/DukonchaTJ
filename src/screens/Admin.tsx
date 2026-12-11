import { useEffect, useState } from 'react';
import { api, imageUrl } from '../lib/api';
import { date, num, tjs } from '../lib/format';
import { go, useQuery } from '../lib/hooks';
import { Button, Card, Empty, ErrorState, Field, Group, Icon, Row, Screen, Segmented, Sheet, Skeleton, Status, Switch, Tile, errorText, useApp } from '../ui';
import { kindTile, type Order } from './Orders';

type AdminTopup = { id: string; amount: number; method_name: string; status: string; reason: string; submitted_at: string; created_at: string; user_id: string; username: string; first_name: string };
type AdminOrder = Order & { cost: number; profit: number; user_id: string; username: string; first_name: string };
type Overview = { topups: AdminTopup[]; orders: AdminOrder[]; stats: { users: number; revenue: number; profit: number; balances: number; revenue_day: number } };
type Tab = 'receipts' | 'orders' | 'prices' | 'methods';

const rejectReasons = ['Деньги не поступили', 'Сумма не совпадает с заявкой', 'Чек недействителен', 'Этот чек уже использован'];
const cancelReasons = ['Временно нет в наличии', 'Неверный получатель', 'Отменено продавцом'];

export function Admin({ tab }: { tab: Tab }) {
  const { t, me } = useApp();
  if (!me.isAdmin) return <Screen back=""><Empty icon="shield" title="403" /></Screen>;
  return <Screen title={t.admin} back="profile" tabs={false}>
    <Segmented value={tab} onChange={(v) => go('admin/' + v, true)} options={[
      { value: 'receipts', label: t.receipts }, { value: 'orders', label: t.orders }, { value: 'prices', label: t.prices }, { value: 'methods', label: t.methods }]} />
    {tab === 'receipts' || tab === 'orders' ? <Queue tab={tab} /> : tab === 'prices' ? <PricingForm /> : <Methods />}
  </Screen>;
}

/* ---------- очередь чеков и заказов ---------- */
function Queue({ tab }: { tab: 'receipts' | 'orders' }) {
  const { t, lang, toast } = useApp();
  const data = useQuery<Overview>('/admin/overview', { poll: 15000 });
  const [photo, setPhoto] = useState('');
  const [reject, setReject] = useState<AdminTopup | null>(null);
  const [act, setAct] = useState<AdminOrder | null>(null);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  const { topups, orders, stats } = data.data;

  async function review(id: string, decision: 'approved' | 'rejected', reason = '') {
    try { await api(`/admin/topups/${id}/review`, { body: { decision, reason } }); toast(decision === 'approved' ? t.st_approved : t.st_rejected); setReject(null); await data.reload(); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function status(id: number, value: 'processing' | 'done' | 'cancelled', reason = '') {
    try { await api(`/admin/orders/${id}/status`, { body: { status: value, reason } }); toast(t['st_' + value as 'st_done']); setAct(null); await data.reload(); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function show(id: string) { try { setPhoto(await imageUrl(`/topups/${id}/receipt`)); } catch (error) { toast(errorText(t, error), 'error'); } }

  const who = (x: { first_name: string; username: string; user_id: string }) => `${x.first_name || 'ID ' + x.user_id}${x.username ? ' @' + x.username : ''}`;
  return <>
    <div className="stats">
      <div className="stat"><span className="t-foot">Выручка за сутки</span><b>{tjs(stats.revenue_day)}</b></div>
      <div className="stat"><span className="t-foot">Прибыль всего</span><b>{tjs(stats.profit)}</b></div>
      <div className="stat"><span className="t-foot">Покупателей</span><b>{num(stats.users)}</b></div>
      <div className="stat"><span className="t-foot">На балансах</span><b>{tjs(stats.balances)}</b></div>
    </div>

    {tab === 'receipts' && (topups.length ? <Group header={t.receipts}>{topups.map((x) =>
      <div key={x.id}>
        <Row icon={<Tile icon="receipt" tone={x.status === 'pending' ? 'orange' : 'gray'} />} title={<>{tjs(x.amount)} · {x.method_name}</>}
          sub={<>{who(x)} · {date(x.submitted_at ?? x.created_at, lang)}{x.reason ? ' · ' + x.reason : ''}</>}
          trailing={<Status status={x.status} />} />
        <div className="row-actions">
          <Button small variant="secondary" icon={<Icon name="image" />} onClick={() => show(x.id)}>Чек</Button>
          {x.status === 'pending' && <>
            <Button small variant="success" onClick={() => review(x.id, 'approved')}>Зачислить</Button>
            <Button small variant="danger" onClick={() => setReject(x)}>Отклонить</Button>
          </>}
        </div>
      </div>)}
    </Group> : <Empty icon="receipt" title="Чеков нет" />)}

    {tab === 'orders' && (orders.length ? <Group header={t.orders}>{orders.map((o) =>
      <Row key={o.id} icon={kindTile(o.kind)} onClick={['paid', 'processing'].includes(o.status) ? () => setAct(o) : undefined}
        title={<>№{o.id} · {o.title}</>}
        sub={<>{o.kind === 'steam' ? o.recipient : '@' + o.recipient} · {who(o)}<br />{tjs(o.price)} · прибыль {tjs(o.profit)} · {date(o.created_at, lang)}</>}
        trailing={<Status status={o.status} />} />)}
    </Group> : <Empty icon="bag" title={t.noOrders} />)}

    {reject && <Sheet title={`Отклонить ${tjs(reject.amount)}?`} onClose={() => setReject(null)}>
      <Group>{rejectReasons.map((r) => <Row key={r} title={r} onClick={() => review(reject.id, 'rejected', r)} tone="danger" />)}</Group>
    </Sheet>}
    {act && <Sheet title={`Заказ №${act.id}`} onClose={() => setAct(null)}>
      <Card tight>
        <div className="t-headline">{act.title}</div>
        <div className="card-row"><span className="t-sub">{act.kind === 'steam' ? 'Логин Steam' : 'Получатель'}</span><b>{act.kind === 'steam' ? act.recipient : '@' + act.recipient}</b></div>
        <div className="card-row"><span className="t-sub">Оплачено</span><b className="num">{tjs(act.price)}</b></div>
        <div className="card-row"><span className="t-sub">Закупка</span><span className="num">{tjs(act.cost)}</span></div>
        <div className="card-row"><span className="t-sub">Прибыль</span><span className="num" style={{ color: 'var(--success)' }}>{tjs(act.profit)}</span></div>
      </Card>
      {act.status === 'paid' && <Button variant="secondary" onClick={() => status(act.id, 'processing')}>Взял в работу</Button>}
      <Button variant="success" onClick={() => status(act.id, 'done')}>Выполнен</Button>
      <Group header="Отменить и вернуть деньги">{cancelReasons.map((r) => <Row key={r} title={r} tone="danger" onClick={() => status(act.id, 'cancelled', r)} />)}</Group>
    </Sheet>}
    {photo && <div className="photo-view" onClick={() => { URL.revokeObjectURL(photo); setPhoto(''); }}><img src={photo} alt="" /></div>}
  </>;
}

/* ---------- цены ---------- */
type Pkg = [number, number];
type Pricing = {
  version: number; rateMicro: number; buyFeeBps: number; bankFeeBps: number; minProfit: number; roundTo: number; support: string;
  stars: { markupBps: number; min: number; max: number; packages: Pkg[] }; premium: { markupBps: number; packages: Pkg[] };
  steam: { markupBps: number; supplierFeeBps: number; minRub: number; maxRub: number };
};
type Quote = { units: number; cost: number; price: number; profit: number; bankFee: number };

const pct = (bps: number) => String(bps / 100).replace('.', ',');
const toBps = (s: string) => Math.round(Number(s.replace(',', '.')) * 100);
const rubText = (kop: number) => String(kop / 100).replace('.', ',');
const toKop = (s: string) => Math.round(Number(s.replace(',', '.')) * 100);

function PricingForm() {
  const { t, toast } = useApp();
  const data = useQuery<{ pricing: Pricing; preview: Record<'stars' | 'premium' | 'steam', Quote[]> }>('/admin/pricing');
  const [p, setP] = useState<Pricing | null>(null);
  useEffect(() => { if (data.data && !p) setP(data.data.pricing); }, [data.data, p]);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!p || !data.data) return <Skeleton height={400} />;
  const set = (patch: Partial<Pricing>) => setP({ ...p, ...patch });

  async function save() {
    try {
      const saved = await api<Pricing>('/admin/pricing', { method: 'PUT', body: p });
      setP(saved); await data.reload(); toast(t.saved);
    } catch (error) { toast(errorText(t, error), 'error'); }
  }
  const numField = (label: string, value: string, onChange: (v: string) => void, hint?: string) =>
    <Field label={label} value={value} onChange={(v) => onChange(v.replace(/[^\d.,]/g, ''))} inputMode="decimal" hint={hint} />;

  const packages = (list: Pkg[], onChange: (l: Pkg[]) => void, unitLabel: string) => <div className="pkg-table">
    <span className="t-foot">{unitLabel}</span><span className="t-foot">Закупка, ₽</span><span />
    {list.map(([u, kop], i) => <PkgRow key={i} units={u} kop={kop}
      onChange={(nu, nk) => onChange(list.map((x, j) => j === i ? [nu, nk] : x))} onRemove={() => onChange(list.filter((_, j) => j !== i))} />)}
    <button type="button" className="link-btn" style={{ gridColumn: '1 / -1', textAlign: 'left', padding: '6px 0' }} onClick={() => onChange([...list, [0, 0]])}>+ Добавить пакет</button>
  </div>;

  const preview = data.data.preview;
  return <>
    <Card>
      <span className="t-headline">Общие</span>
      {numField('Курс: TJS за 1 ₽', String(p.rateMicro / 1e6).replace('.', ','), (v) => set({ rateMicro: Math.round(Number(v.replace(',', '.')) * 1e6) }), 'Сколько сомони стоит вам 1 рубль закупки')}
      {numField('Комиссия при закупке, %', pct(p.buyFeeBps), (v) => set({ buyFeeBps: toBps(v) }), 'Комиссия площадки/обмена при покупке (Playerok и т.п.)')}
      {numField('Комиссия банка на приём, %', pct(p.bankFeeBps), (v) => set({ bankFeeBps: toBps(v) }), 'Если банк берёт % с входящих переводов')}
      {numField('Минимальная прибыль с заказа, TJS', rubText(p.minProfit), (v) => set({ minProfit: toKop(v) }))}
      <Field label="Поддержка (username)" value={p.support} onChange={(v) => set({ support: v.replace(/[^\w@]/g, '') })} prefix={<Icon name="at" />} />
    </Card>
    <Card>
      <span className="t-headline">⭐️ Stars</span>
      {numField('Наценка, %', pct(p.stars.markupBps), (v) => set({ stars: { ...p.stars, markupBps: toBps(v) } }))}
      <div className="btn-row">
        {numField('Мин.', String(p.stars.min), (v) => set({ stars: { ...p.stars, min: Number(v) || 0 } }))}
        {numField('Макс.', String(p.stars.max), (v) => set({ stars: { ...p.stars, max: Number(v) || 0 } }))}
      </div>
      {packages(p.stars.packages, (l) => set({ stars: { ...p.stars, packages: l } }), 'Звёзд')}
    </Card>
    <Card>
      <span className="t-headline">💎 Premium</span>
      {numField('Наценка, %', pct(p.premium.markupBps), (v) => set({ premium: { ...p.premium, markupBps: toBps(v) } }))}
      {packages(p.premium.packages, (l) => set({ premium: { ...p.premium, packages: l } }), 'Месяцев')}
    </Card>
    <Card>
      <span className="t-headline">🎮 Steam</span>
      {numField('Наценка, %', pct(p.steam.markupBps), (v) => set({ steam: { ...p.steam, markupBps: toBps(v) } }))}
      {numField('Комиссия поставщика сверху суммы, %', pct(p.steam.supplierFeeBps), (v) => set({ steam: { ...p.steam, supplierFeeBps: toBps(v) } }), 'Например 10% → за 1000 ₽ на Steam платите 1100 ₽')}
      <div className="btn-row">
        {numField('Мин., ₽', String(p.steam.minRub), (v) => set({ steam: { ...p.steam, minRub: Number(v) || 0 } }))}
        {numField('Макс., ₽', String(p.steam.maxRub), (v) => set({ steam: { ...p.steam, maxRub: Number(v) || 0 } }))}
      </div>
    </Card>
    <Button onClick={save}>{t.save}</Button>
    <Group header="Итоговые цены (после сохранения)" footer="Цена всегда округляется вверх: прибыль не бывает ниже минимальной.">
      {(['stars', 'premium', 'steam'] as const).flatMap((k) => preview[k].map((q) =>
        <Row key={k + q.units} icon={kindTile(k)} title={k === 'stars' ? `${num(q.units)} Stars` : k === 'premium' ? `${q.units} мес.` : `${num(q.units)} ₽`}
          sub={`закупка ${tjs(q.cost)} · прибыль ${tjs(q.profit)}`} value={tjs(q.price)} strong />))}
    </Group>
  </>;
}

function PkgRow({ units, kop, onChange, onRemove }: { units: number; kop: number; onChange(u: number, k: number): void; onRemove(): void }) {
  const [u, setU] = useState(String(units || ''));
  const [r, setR] = useState(kop ? rubText(kop) : '');
  return <>
    <input className="mini-input" inputMode="numeric" value={u} onChange={(e) => { setU(e.target.value); onChange(Number(e.target.value) || 0, toKop(r || '0')); }} />
    <input className="mini-input" inputMode="decimal" value={r} onChange={(e) => { setR(e.target.value); onChange(Number(u) || 0, toKop(e.target.value || '0')); }} />
    <button type="button" className="icon-btn" aria-label="Удалить" onClick={onRemove}><Icon name="close" /></button>
  </>;
}

/* ---------- реквизиты ---------- */
type Method = { id: string; name: string; logo: string; details: string; recipient: string; app_link: string; note: string; enabled: boolean; position: number };
const logos = ['/cards/alif.svg', '/cards/dc_city.svg', '/cards/mastercard.svg', '/cards/yoomoney.svg'];

function Methods() {
  const data = useQuery<Method[]>('/admin/methods');
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  return <>
    {data.data.map((m) => <MethodCard key={m.id} method={m} saved={data.reload} />)}
    <span className="t-foot" style={{ padding: '0 16px' }}>Ссылка банка открывает приложение. <b>{'{amount}'}</b> заменится суммой, например DC: https://pay.dc.tj/?a=НОМЕР&amp;s={'{amount}'}&amp;c=&amp;f1=133</span>
  </>;
}

function MethodCard({ method, saved }: { method: Method; saved(): void }) {
  const { t, toast } = useApp();
  const [m, setM] = useState(method);
  const set = (patch: Partial<Method>) => setM({ ...m, ...patch });
  async function save() {
    try { await api('/admin/methods/' + m.id, { method: 'PUT', body: m }); toast(t.saved); saved(); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <Card>
    <div className="card-row">
      <div className="card-row" style={{ justifyContent: 'flex-start' }}><Tile img={m.logo} tone="white" /><b>{m.name}</b></div>
      <Switch label="Включено" checked={m.enabled} onChange={(v) => set({ enabled: v })} />
    </div>
    <Field label="Название" value={m.name} onChange={(v) => set({ name: v })} />
    <Field label="Номер телефона / карты" value={m.details} onChange={(v) => set({ details: v })} inputMode="numeric" />
    <Field label="Получатель (имя)" value={m.recipient} onChange={(v) => set({ recipient: v })} />
    <Field label="Ссылка банка (необязательно)" value={m.app_link} onChange={(v) => set({ app_link: v.trim() })} placeholder="https://…" />
    <Field label="Подсказка покупателю" value={m.note} onChange={(v) => set({ note: v })} />
    <div className="chips">{logos.map((l) => <button key={l} type="button" className="chip" aria-pressed={m.logo === l} onClick={() => set({ logo: l })}><img src={l} alt="" style={{ height: 22 }} /></button>)}</div>
    <Button variant="secondary" onClick={save}>{t.save}</Button>
  </Card>;
}
