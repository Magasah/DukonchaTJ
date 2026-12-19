import { StorageAdmin } from './AdminStorage';
import { AutoAdmin } from './AdminAuto';
import { useEffect, useState } from 'react';
import { api, imageUrl } from '../lib/api';
import { date, num, tjs } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { Badge, Button, Card, CopyButton, Empty, ErrorState, Field, Group, Icon, Notice, Row, Screen, Segmented, Sheet, Skeleton, Status, Tile, errorText, useApp } from '../ui';
import { AppSettingsForm, BannersAdmin, Chat, Chats, ReviewsAdmin, UserProfile, Users } from './AdminMore';
import { AdminCatalogHome, AdminCategory, AdminProduct } from './AdminCatalog';
import { SecurityAdmin, TwoFactorGate } from './AdminSecurity';
import { BroadcastAdmin } from './AdminBroadcast';
import { CoinsAdmin } from './AdminCoins';
import { ContactUser } from './AdminContact';
import { kindTile, type Order } from './Orders';

type AdminTopup = { id: string; amount: number; fee: number; pay_amount: number; method_name: string; status: string; reason: string; submitted_at: string; created_at: string; user_id: string; username: string; first_name: string;
  receipt_similar?: string | null; receipt_distance?: number | null; similar_status?: string; similar_other_user?: boolean };
type AdminOrder = Order & { cost: number; profit: number; user_id: string; username: string; first_name: string; lang?: string; delivery_mode?: string | null; input_label?: string | null; input_type?: string | null;
  has_secret?: boolean; fix_requested_at?: string | null; fix_submitted_at?: string | null; fix_reason?: string; fix_count?: number; code_requested_at?: string | null; code_submitted_at?: string | null; has_code?: boolean; secret_wiped_at?: string | null; ready_at?: string | null; ingame_handoff?: boolean };
export type Stats = { users: number; users_day: number; revenue: number; profit: number; balances: number; revenue_day: number; pending_topups: number; open_orders: number; unread_chats: number };
type Overview = { topups: AdminTopup[]; orders: AdminOrder[]; stats: Stats };

const rejectReasons = ['Деньги не поступили', 'Сумма не совпадает с заявкой', 'Чек недействителен', 'Этот чек уже использован'];
const cancelReasons = ['Временно нет в наличии', 'Неверный получатель', 'Отменено продавцом'];
const titles: Record<string, string> = {
  receipts: 'Чеки', orders: 'Заказы', chats: 'Чаты поддержки', chat: 'Чат', users: 'Пользователи', user: 'Профиль',
  banners: 'Баннеры и реклама', prices: 'Цены', methods: 'Реквизиты', settings: 'Оформление и режимы',
  catalog: 'Товары и категории', category: 'Категория', product: 'Товар', reviews: 'Отзывы', security: 'Безопасность', broadcast: 'Рассылка', coins: 'Танга и розыгрыши', storage: 'Хранение данных', auto: 'Автовыдача Fragment',
};

/** Маршруты: admin, admin/receipts, admin/chat/12, admin/user/123… */
export function Admin({ section, id, query }: { section: string; id: string; query: URLSearchParams }) {
  const { me } = useApp();
  if (!me.isAdmin) return <Screen back=""><Empty icon="shield" title="403" /></Screen>;
  return <TwoFactorGate><AdminScreens section={section} id={id} query={query} /></TwoFactorGate>;
}

function AdminScreens({ section, id, query }: { section: string; id: string; query: URLSearchParams }) {
  const { t } = useApp();
  if (!section) return <Screen title={t.admin} back="profile" tabs={false}><AdminHome /></Screen>;
  const back = section === 'chat' ? 'admin/chats' : section === 'user' ? 'admin/users' : section === 'category' ? 'admin/catalog' : section === 'product' ? 'admin/category/' + (query.get('cat') ?? '') : 'admin';
  return <Screen title={titles[section] ?? t.admin} back={back} tabs={false}>
    {section === 'receipts' || section === 'orders' ? <Queue tab={section} />
      : section === 'prices' ? <PricingForm /> : section === 'methods' ? <Methods />
      : section === 'chats' ? <Chats /> : section === 'chat' ? <Chat id={Number(id)} />
      : section === 'users' ? <Users /> : section === 'user' ? <UserProfile id={id} />
      : section === 'banners' ? <BannersAdmin /> : section === 'settings' ? <AppSettingsForm />
      : section === 'coins' ? <CoinsAdmin /> : section === 'reviews' ? <ReviewsAdmin /> : section === 'security' ? <SecurityAdmin /> : section === 'broadcast' ? <BroadcastAdmin /> : section === 'storage' ? <StorageAdmin /> : section === 'auto' ? <AutoAdmin />
      : section === 'catalog' ? <AdminCatalogHome /> : section === 'category' ? <AdminCategory id={id} /> : section === 'product' ? <AdminProduct id={id} categoryId={query.get('cat') ?? ''} />
      : <Empty icon="alert" title="404" />}
  </Screen>;
}

function AdminHome() {
  const { me } = useApp();
  const data = useQuery<Overview>('/admin/overview', { poll: 15000 });
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  const s = data.data.stats;
  return <>
    {!me.app.seller?.name && <a href="#/admin/settings" style={{ textDecoration: 'none' }}><Notice icon="alert" tone="warning">Перед запуском впишите данные продавца (ФИО/ИП, ИНН, город) — они нужны в правилах. Оформление и режимы → Продавец.</Notice></a>}
    <div className="stats">
      <div className="stat"><span className="t-foot">Выручка за сутки</span><b>{tjs(s.revenue_day)}</b></div>
      <div className="stat"><span className="t-foot">Прибыль всего</span><b>{tjs(s.profit)}</b></div>
      <div className="stat"><span className="t-foot">Покупателей</span><b>{num(s.users)} <small className="t-foot">+{s.users_day}</small></b></div>
      <div className="stat"><span className="t-foot">На балансах</span><b>{tjs(s.balances)}</b></div>
    </div>
    <Group header="Работа">
      <Row href="#/admin/receipts" icon={<Tile icon="receipt" tone="orange" />} title="Чеки" trailing={<Badge n={s.pending_topups} />} />
      <Row href="#/admin/orders" icon={<Tile icon="bag" tone="green" />} title="Заказы" trailing={<Badge n={s.open_orders} />} />
      <Row href="#/admin/chats" icon={<Tile icon="chat" tone="indigo" />} title="Чаты поддержки" trailing={<Badge n={s.unread_chats} />} />
      <Row href="#/admin/users" icon={<Tile icon="users" tone="blue" />} title="Пользователи" />
      <Row href="#/admin/reviews" icon={<Tile icon="star" tone="star" />} title="Отзывы" sub="Скрыть, ответить от магазина" />
      <Row href="#/admin/auto" icon={<Tile icon="star" tone="star" />} title="Автовыдача Fragment" sub="Stars и Premium — бот сам покупает в Fragment" />
      <Row href="#/admin/coins" icon={<Tile img="/brand/tanga/coin.svg" tone="plain" />} title="Танга и розыгрыши" sub="Кешбэк, задания спонсоров, розыгрыши" />
    </Group>
    <Group header="Магазин">
      <Row href="#/admin/catalog" icon={<Tile icon="bag" tone="indigo" />} title="Товары и категории" sub="CPM2, NFT, TikTok, Standoff 2, Robux…" />
      <Row href="#/admin/banners" icon={<Tile icon="image" tone="red" />} title="Баннеры и реклама" />
      <Row href="#/admin/prices" icon={<Tile icon="tag" tone="green" />} title="Цены и комиссии" />
      <Row href="#/admin/methods" icon={<Tile icon="bank" tone="gray" />} title="Реквизиты и банки" />
      <Row href="#/admin/settings" icon={<Tile icon="sparkles" tone="indigo" />} title="Оформление и режимы" sub="Сезонный стиль, обслуживание" />
      <Row href="#/admin/broadcast" icon={<Tile icon="send" tone="blue" />} title="Рассылка" sub="Сообщение всем покупателям в бот" />
      <Row href="#/admin/security" icon={<Tile icon="shield" tone="green" />} title="Безопасность" sub="2FA, журнал действий" />
      <Row href="#/admin/storage" icon={<Tile icon="chart" tone="gray" />} title="Хранение данных" sub="Место на сервере, очистка старых чеков и фото" />
    </Group>
  </>;
}

/* ---------- очередь чеков и заказов ---------- */
function Queue({ tab }: { tab: 'receipts' | 'orders' }) {
  const { t, lang, toast } = useApp();
  const data = useQuery<Overview>('/admin/overview', { poll: 15000 });
  const [photo, setPhoto] = useState('');
  const [reject, setReject] = useState<AdminTopup | null>(null);
  const [act, setAct] = useState<AdminOrder | null>(null);
  const [fix, setFix] = useState<AdminOrder | null>(null);
  const [delivery, setDelivery] = useState('');
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  const { topups, orders } = data.data;

  async function review(id: string, decision: 'approved' | 'rejected', reason = '') {
    try { await api(`/admin/topups/${id}/review`, { body: { decision, reason } }); toast(decision === 'approved' ? t.st_approved : t.st_rejected); setReject(null); await data.reload(); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function status(id: number, value: 'processing' | 'done' | 'cancelled', reason = '') {
    try { await api(`/admin/orders/${id}/status`, { body: { status: value, reason, delivery } }); setDelivery(''); toast(t['st_' + value as 'st_done']); setAct(null); await data.reload(); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function show(id: string) { try { setPhoto(await imageUrl(`/topups/${id}/receipt`)); } catch (error) { toast(errorText(t, error), 'error'); } }

  // «@» только у username Telegram; ID игрока, ID установки, логин Steam — как есть.
  const recipientText = (o: AdminOrder) => (o.kind === 'stars' || o.kind === 'premium' || o.input_type === 'tg_username' ? '@' : '') + o.recipient;
  const who = (x: { first_name: string; username: string; user_id: string }) => `${x.first_name || 'ID ' + x.user_id}${x.username ? ' @' + x.username : ''}`;
  return <>

    {tab === 'receipts' && (topups.length ? <Group header={t.receipts}>{topups.map((x) =>
      <div key={x.id}>
        <Row icon={<Tile icon="receipt" tone={x.status === 'pending' ? 'orange' : 'gray'} />} title={<>{tjs(x.pay_amount)} · {x.method_name}</>}
          sub={<><a href={'#/admin/user/' + x.user_id}>{who(x)}</a> · {date(x.submitted_at ?? x.created_at, lang)}{x.fee ? ` · на баланс ${tjs(x.amount)}` : ''}{x.reason ? ' · ' + x.reason : ''}</>}
          trailing={<Status status={x.status} />} />
        {x.receipt_similar && <div className="row-warning t-foot">⚠️ Похоже на повторный чек ({Math.round((1 - (x.receipt_distance ?? 0) / 1024) * 100)}%): заявка {x.receipt_similar.slice(0, 8)} — {x.similar_status === 'approved' ? 'уже зачислена' : x.similar_status === 'pending' ? 'ждёт проверки' : 'отклонена'}{x.similar_other_user ? ', другой покупатель' : ''}. Сверьте время и номер операции в банке.</div>}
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
      <div key={o.id}><Row icon={kindTile(o.kind, o.icon)} onClick={['paid', 'processing'].includes(o.status) ? () => setAct(o) : undefined}
        title={<>№{o.id} · {o.title}</>}
        sub={<>{recipientText(o)} · {who(o)}<br />{tjs(o.price)} · прибыль {tjs(o.profit)} · {date(o.created_at, lang)}
          {o.fix_requested_at && !o.fix_submitted_at && ['paid', 'processing'].includes(o.status) && <><br /><span style={{ color: 'var(--warning)' }}>⏳ ждём новые данные</span></>}
          {o.ingame_handoff && ['paid', 'processing'].includes(o.status) && <><br /><span style={{ color: o.ready_at ? 'var(--success)' : 'var(--text-2)' }}>{o.ready_at ? `🎮 в игре и готов · ${new Date(o.ready_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '🎮 ждём «Готов»'}</span></>}
          {o.fix_submitted_at && ['paid', 'processing'].includes(o.status) && <><br /><span style={{ color: 'var(--success)' }}>✏️ данные исправлены</span></>}</>}
        trailing={<Status status={o.status} />} />
        {['paid', 'processing'].includes(o.status) && <div className="row-actions">
          {o.status === 'paid' && <Button small variant="secondary" onClick={() => status(o.id, 'processing')}>В работу</Button>}
          <Button small variant="success" onClick={() => setAct(o)}>Выполнить</Button>
        </div>}</div>)}
    </Group> : <Empty icon="bag" title={t.noOrders} />)}

    {reject && <Sheet title={`Отклонить ${tjs(reject.amount)}?`} onClose={() => setReject(null)}>
      <Group>{rejectReasons.map((r) => <Row key={r} title={r} onClick={() => review(reject.id, 'rejected', r)} tone="danger" />)}</Group>
    </Sheet>}
    {act && <Sheet title={`Заказ №${act.id}`} onClose={() => setAct(null)}>
      <Card tight>
        <div className="t-headline">{act.title}</div>
        {act.recipient && <div className="card-row"><span className="t-sub" style={{ flex: 'none' }}>{act.kind === 'steam' ? 'Логин Steam' : act.input_label || 'Получатель'}</span><b style={{ overflowWrap: 'anywhere', textAlign: 'right' }}>{recipientText(act)}</b></div>}
        <div className="card-row"><span className="t-sub">Оплачено</span><b className="num">{tjs(act.price)}</b></div>
        <div className="card-row"><span className="t-sub">Закупка</span><span className="num">{tjs(act.cost)}</span></div>
        <div className="card-row"><span className="t-sub">Прибыль</span><span className="num" style={{ color: 'var(--success)' }}>{tjs(act.profit)}</span></div>
      </Card>
      {(act.input_type === 'tg_login' || act.input_type === 'tiktok_login') && !(act.fix_requested_at && !act.fix_submitted_at) && <LoginPanel order={act} />}
      {act.fix_requested_at && !act.fix_submitted_at
        ? <Notice icon="clock">Ждём новые данные от покупателя. Если он не ответит за 24 часа, заказ отменится сам с возвратом денег.</Notice>
        : (act.kind !== 'product' || (act.input_type && act.input_type !== 'none')) && <Button variant="secondary" icon={<Icon name="pencil" />} onClick={() => setFix(act)}>Данные неверные — попросить заново</Button>}
      <ContactUser userId={String(act.user_id)} username={act.username} name={act.first_name} lang={act.lang} orderId={act.id} />
      {act.status === 'paid' && <Button variant="secondary" onClick={() => status(act.id, 'processing')}>Взял в работу</Button>}
      {act.kind === 'product' && <label className="field"><span className="t-caps">{act.delivery_mode === 'code' ? 'Код для покупателя (обязательно)' : 'Данные для покупателя (необязательно)'}</span>
        <textarea className="mini-input" style={{ height: 72, padding: 10 }} value={delivery} onChange={(e) => setDelivery(e.target.value)} /></label>}
      <Button variant="success" disabled={act.delivery_mode === 'code' && !delivery.trim()} onClick={() => status(act.id, 'done')}>Выполнен</Button>
      <Group header="Отменить и вернуть деньги">{cancelReasons.map((r) => <Row key={r} title={r} tone="danger" onClick={() => status(act.id, 'cancelled', r)} />)}</Group>
    </Sheet>}
    {fix && <FixRequestSheet order={fix} onClose={() => setFix(null)} done={() => { setFix(null); setAct(null); data.reload(); }} />}
    {photo && <div className="photo-view" onClick={() => { URL.revokeObjectURL(photo); setPhoto(''); }}><img src={photo} alt="" /></div>}
  </>;
}

/* ---------- «данные неверные» ---------- */
const fixLabels: Record<string, string> = {
  bad_password: 'Неверный пароль', bad_login: 'Неверный логин', no_account: 'Аккаунт не найден', twofa: 'Включена двухэтапная проверка',
  bad_id: 'Неверный ID', bad_username: 'Неверный никнейм', bad_data: 'Данные указаны неверно',
};
function FixRequestSheet({ order, onClose, done }: { order: AdminOrder; onClose(): void; done(): void }) {
  const { t, toast } = useApp();
  const [custom, setCustom] = useState('');
  const login = order.input_type === 'tg_login' || order.input_type === 'tiktok_login';
  const list = login ? ['bad_password', 'bad_login', 'no_account', 'twofa'] : ['bad_id', 'bad_username', 'no_account', 'bad_data'];
  async function send(reason: string) {
    try { await api(`/admin/orders/${order.id}/request-fix`, { body: { reason } }); toast('Покупателю отправлена просьба прислать данные заново'); done(); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <Sheet title={`Заказ №${order.id}: что не так?`} onClose={onClose}>
    <span className="t-sub">Покупатель получит сообщение в боте и форму в заказе. Пароль и код из заказа сотрутся сразу. Нет ответа 24 часа — заказ отменится с возвратом денег.</span>
    <Group>{list.map((r) => <Row key={r} title={fixLabels[r]} onClick={() => send(r)} />)}</Group>
    <Card tight>
      <Field label="Своя причина (увидит покупатель)" value={custom} onChange={setCustom} placeholder="Например: аккаунт заблокирован" />
      <Button small disabled={!custom.trim()} onClick={() => send(custom.trim())}>Отправить</Button>
    </Card>
  </Sheet>;
}

/* ---------- вход в аккаунт покупателя ---------- */
type Secret = { login: string; password: string; code: string };
/** Данные входа: открываются по кнопке (каждое открытие — в журнале), код запрашивается у покупателя через бот. */
function LoginPanel({ order }: { order: AdminOrder }) {
  const { t, toast } = useApp();
  const [secret, setSecret] = useState<Secret | null>(null);
  const [requested, setRequested] = useState(!!order.code_requested_at);
  async function reveal() { try { setSecret(await api<Secret>(`/admin/orders/${order.id}/secret`, { body: {} })); } catch (error) { toast(errorText(t, error), 'error'); } }
  async function requestCode() {
    try { await api(`/admin/orders/${order.id}/request-code`, { body: {} }); setRequested(true); setSecret(null); toast('Покупателю пришла просьба ввести код'); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <Card tight>
    <span className="t-headline">🔐 Вход в аккаунт · {order.input_type === 'tg_login' ? 'Telegram' : 'TikTok'}</span>
    {secret ? <>
      <div className="card-row"><span className="t-sub" style={{ flex: 'none' }}>Логин</span><span className="secret-box" style={{ flex: 1 }}>{secret.login}</span><CopyButton text={secret.login} /></div>
      {secret.password && <div className="card-row"><span className="t-sub" style={{ flex: 'none' }}>Пароль</span><span className="secret-box" style={{ flex: 1 }}>{secret.password}</span><CopyButton text={secret.password} /></div>}
      {secret.code ? <div className="card-row"><span className="t-sub" style={{ flex: 'none' }}>Код</span><span className="secret-box" style={{ flex: 1 }}>{secret.code}</span><CopyButton text={secret.code} /></div>
        : <span className="t-foot">{requested ? 'Код ещё не пришёл — покупатель вводит его в заказе. Нажмите «Показать» ещё раз через минуту.' : 'Код не запрошен.'}</span>}
    </> : <span className="t-sub">Логин: <b>{order.recipient}</b> · пароль {order.has_secret ? 'указан' : order.input_type === 'tg_login' ? 'не включён' : '—'} · код {order.has_code ? 'получен ✅' : requested ? 'запрошен ⏳' : 'не запрошен'}</span>}
    <div className="btn-row">
      <Button small variant="secondary" onClick={reveal}>{secret ? 'Обновить' : 'Показать данные'}</Button>
      <Button small variant="secondary" onClick={requestCode}>{requested ? 'Запросить код снова' : 'Запросить код'}</Button>
    </div>
    <span className="t-foot">Пароль и код стираются сами, когда вы отметите заказ выполненным или отмените его (и в любом случае через 48 часов). Каждое открытие пишется в журнал.</span>
  </Card>;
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
    <RateCard onApplied={(rateMicro) => { setP((cur) => cur && { ...cur, rateMicro }); void data.reload().then(() => setP(null)); }} />
    <Card>
      <span className="t-headline">Общие</span>
      {numField('Курс вручную: TJS за 1 ₽', String(p.rateMicro / 1e6).replace('.', ','), (v) => set({ rateMicro: Math.round(Number(v.replace(',', '.')) * 1e6) }), 'В авто-режиме это поле обновляется само каждый час')}
      <span className="t-caps">Округление цены вверх</span>
      <div className="chips">{[[1, 'до дирама'], [10, 'до 10 дирам'], [100, 'до сомони']].map(([v, l]) =>
        <button key={v} type="button" className="chip" aria-pressed={p.roundTo === v} onClick={() => set({ roundTo: v as number })}>{l}</button>)}</div>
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

type Rate = { mode: 'auto' | 'manual'; safetyBps: number; rateMicro: number; last: { sellMicro: number; fetchedAt: string; applied: number } | null; error?: string | null };

/** Курс: авто по Alif (курс продажи рубля + запас) или вручную. */
function RateCard({ onApplied }: { onApplied(rateMicro: number): void }) {
  const { toast, t, lang } = useApp();
  const data = useQuery<Rate>('/admin/rate');
  const [safety, setSafety] = useState<string | null>(null);
  if (!data.data) return <Skeleton height={160} />;
  const r = data.data;
  const shown = safety ?? String(r.safetyBps / 100).replace('.', ',');
  async function save(mode = r.mode) {
    try { data.set(await api<Rate>('/admin/rate', { method: 'PUT', body: { mode, safetyBps: toBps(shown || '0') } })); toast(t.saved); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function refresh() {
    const next = await api<Rate>('/admin/rate/refresh', { body: {} });
    data.set(next);
    if (next.error) toast('Alif не ответил — курс прежний', 'error'); else { toast(`1 ₽ = ${next.rateMicro / 1e6} TJS`); onApplied(next.rateMicro); }
  }
  return <Card>
    <div className="card-row"><span className="t-headline">Курс рубля</span><b className="num">{(r.rateMicro / 1e6).toFixed(4).replace('.', ',')} TJS</b></div>
    <Segmented<'auto' | 'manual'> value={r.mode} onChange={(v) => void save(v)} options={[{ value: 'auto', label: 'Авто (Alif)' }, { value: 'manual', label: 'Вручную' }]} />
    {r.mode === 'auto' && <>
      <span className="t-sub">Каждый час берём курс <b>продажи</b> рубля в Alif (по нему вы покупаете рубли) и добавляем запас. Все цены пересчитываются сами — в минус не уйдёте. Если Alif не ответил, курс не меняется.</span>
      <Field label="Запас к курсу, %" value={shown} onChange={(v) => setSafety(v.replace(/[^\d.,]/g, ''))} inputMode="decimal" hint="1% покрывает скачки курса между обновлениями" />
      {r.last && <span className="t-foot">Alif: {(r.last.sellMicro / 1e6).toFixed(4)} · обновлено {date(r.last.fetchedAt, lang)}</span>}
      <div className="btn-row"><Button variant="secondary" onClick={() => save()}>{t.save}</Button><Button variant="secondary" onClick={refresh} icon={<Icon name="refresh" />}>Обновить сейчас</Button></div>
    </>}
  </Card>;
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
type Method = { id: string; name: string; logo: string; details: string; recipient: string; app_link: string; note: string;
  status: 'active' | 'paused' | 'hidden'; fee_bps: number; min_amount: number; paused_text: string; position: number };
const logos = ['/cards/alif.svg', '/cards/dc_city.svg', '/cards/mastercard.svg', '/cards/yoomoney.svg'];

function Methods() {
  const data = useQuery<Method[]>('/admin/methods');
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  return <>
    {data.data.map((m) => <MethodCard key={m.id} method={m} saved={data.reload} />)}
    <span className="t-foot" style={{ padding: '0 16px' }}>Ссылка банка открывает приложение. <b>{'{amount}'}</b> заменится суммой к переводу, например DC: https://pay.dc.tj/?a=НОМЕР&amp;s={'{amount}'}&amp;c=&amp;f1=133</span>
  </>;
}

function MethodCard({ method, saved }: { method: Method; saved(): void }) {
  const { t, toast } = useApp();
  const [m, setM] = useState(method);
  const [fee, setFee] = useState(String(method.fee_bps / 100).replace('.', ','));
  const [min, setMin] = useState(String(method.min_amount / 100).replace('.', ','));
  const set = (patch: Partial<Method>) => setM({ ...m, ...patch });
  async function save(next = m) {
    const body = { ...next, fee_bps: toBps(fee), min_amount: toKop(min) };
    try { await api('/admin/methods/' + m.id, { method: 'PUT', body }); setM(body); toast(t.saved); saved(); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  // Быстрое переключение статуса сохраняется сразу — у всех покупателей банк станет «временно не работает».
  const quick = (status: Method['status']) => { const next = { ...m, status }; setM(next); void save(next); };
  return <Card>
    <div className="card-row" style={{ justifyContent: 'flex-start' }}><Tile img={m.logo} tone="white" /><b style={{ flex: 1 }}>{m.name}</b>
      <Status label={m.status === 'active' ? 'Работает' : m.status === 'paused' ? 'Не работает' : 'Скрыт'} tone={m.status === 'active' ? 'success' : m.status === 'paused' ? 'danger' : 'neutral'} /></div>
    <Segmented value={m.status} onChange={quick} options={[{ value: 'active', label: 'Работает' }, { value: 'paused', label: 'Не работает' }, { value: 'hidden', label: 'Скрыт' }]} />
    {m.status === 'paused' && <Field label="Что увидят покупатели" value={m.paused_text} onChange={(v) => set({ paused_text: v })} placeholder={t.methodPaused} />}
    <Field label="Номер телефона / карты" value={m.details} onChange={(v) => set({ details: v })} inputMode="numeric" />
    <Field label="Получатель (имя)" value={m.recipient} onChange={(v) => set({ recipient: v })} />
    <div className="btn-row">
      <Field label="Комиссия банка, %" value={fee} onChange={(v) => setFee(v.replace(/[^\d.,]/g, ''))} inputMode="decimal" hint={`со 100 TJS: ${tjs(Math.ceil(10000 * toBps(fee || '0') / 10000))}`} />
      <Field label="Минимум, TJS" value={min} onChange={(v) => setMin(v.replace(/[^\d.,]/g, ''))} inputMode="decimal" />
    </div>
    <Field label="Название" value={m.name} onChange={(v) => set({ name: v })} />
    <Field label="Ссылка банка (необязательно)" value={m.app_link} onChange={(v) => set({ app_link: v.trim() })} placeholder="https://…" />
    <Field label="Подсказка покупателю" value={m.note} onChange={(v) => set({ note: v })} />
    <div className="chips">{logos.map((l) => <button key={l} type="button" className="chip" aria-pressed={m.logo === l} onClick={() => set({ logo: l })}><img src={l} alt="" style={{ height: 22 }} /></button>)}</div>
    <Button variant="secondary" onClick={() => save()}>{t.save}</Button>
  </Card>;
}
