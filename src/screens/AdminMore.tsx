import { CoinAdjust } from './AdminCoins';
import { ContactUser } from './AdminContact';
import { Avatar } from '../ui/Avatar';
import { useEffect, useRef, useState } from 'react';
import { api, newKey } from '../lib/api';
import { date, num, parseMoney, tjs } from '../lib/format';
import { go, useQuery } from '../lib/hooks';
import { openLink } from '../lib/telegram';
import { ChatMessages, type ChatMessage } from '../ui/Chat';
import { Badge, Button, Card, Empty, ErrorState, Field, Group, Icon, Row, Segmented, Sheet, Skeleton, Status, Switch, Tile, errorText, useApp, type AppConfig, type Season } from '../ui';
import { kindTile, type Order } from './Orders';

const who = (x: { first_name?: string; username?: string; user_id?: string; id?: string | number }) =>
  `${x.first_name || 'ID ' + (x.user_id ?? x.id)}${x.username ? ' @' + x.username : ''}`;

/* ---------- чаты поддержки ---------- */
type TicketRow = { id: number; status: string; unread_admin: number; updated_at: string; user_id: string; first_name: string; username: string; last_text: string };
type AdminTicket = { id: number; status: 'open' | 'closed'; user_id: string; first_name: string; username: string; lang: string; balance: number; messages: ChatMessage[] };

export function Chats() {
  const { lang } = useApp();
  const data = useQuery<TicketRow[]>('/admin/support', { poll: 10000 });
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  if (!data.data.length) return <Empty icon="chat" title="Вопросов пока нет" />;
  return <Group>{data.data.map((c) =>
    <Row key={c.id} href={'#/admin/chat/' + c.id} icon={<Tile icon="chat" tone={c.status === 'open' ? 'indigo' : 'gray'} />}
      title={<>{who(c)} {c.status === 'closed' && <span className="t-foot">· закрыт</span>}</>}
      sub={<>{(c.last_text ?? '').slice(0, 70)}<br />{date(c.updated_at, lang)}</>} trailing={<Badge n={c.unread_admin} />} />)}
  </Group>;
}

type QuickReply = { title: string; ru: string; tj: string; en: string };
/** Текст шаблона на языке покупателя, {name} → имя. */
const quickText = (q: QuickReply, lang: string, name: string) => ((lang === 'tj' && q.tj) || (lang === 'en' && q.en) || q.ru).replace(/\{name\}/g, name || '');

/** Редактор быстрых ответов: название-кнопка и текст на трёх языках. */
function QuickRepliesEditor({ list, onClose, saved }: { list: QuickReply[]; onClose(): void; saved(list: QuickReply[]): void }) {
  const { t, toast } = useApp();
  const [items, setItems] = useState(list);
  const [edit, setEdit] = useState<number | null>(null);
  const cur = edit === null ? null : items[edit];
  const patch = (k: keyof QuickReply) => (v: string) => setItems(items.map((x, i) => (i === edit ? { ...x, [k]: v } : x)));
  async function save() {
    try { saved(await api<QuickReply[]>('/admin/quick-replies', { method: 'PUT', body: { list: items } })); toast('Сохранено'); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  if (cur) return <Sheet title="Шаблон" onClose={() => setEdit(null)}>
    <Card>
      <Field label="Кнопка" value={cur.title} onChange={patch('title')} placeholder="Деньги зачислены" />
      <label className="field"><span className="field-label"><span className="t-caps">Текст (рус)</span></span><textarea className="textarea" rows={3} value={cur.ru} onChange={(e) => patch('ru')(e.target.value)} /></label>
      <label className="field"><span className="field-label"><span className="t-caps">Текст (тоҷ)</span></span><textarea className="textarea" rows={3} value={cur.tj} onChange={(e) => patch('tj')(e.target.value)} /></label>
      <label className="field"><span className="field-label"><span className="t-caps">Текст (eng)</span></span><textarea className="textarea" rows={3} value={cur.en} onChange={(e) => patch('en')(e.target.value)} /></label>
      <span className="t-foot">{'{name}'} заменится на имя покупателя. Покупателю уйдёт текст на его языке.</span>
    </Card>
    <Button onClick={() => setEdit(null)}>Готово</Button>
    <Button variant="danger" onClick={() => { setItems(items.filter((_, i) => i !== edit)); setEdit(null); }}>Удалить шаблон</Button>
  </Sheet>;
  return <Sheet title="Быстрые ответы" onClose={onClose}>
    <Group>{items.map((x, i) => <Row key={i} onClick={() => setEdit(i)} title={x.title} sub={x.ru.slice(0, 80)} />)}</Group>
    <Button variant="secondary" disabled={items.length >= 30} onClick={() => { setItems([...items, { title: 'Новый', ru: '', tj: '', en: '' }]); setEdit(items.length); }}>Добавить шаблон</Button>
    <Button disabled={items.some((x) => !x.title.trim() || !x.ru.trim())} onClick={save}>Сохранить</Button>
  </Sheet>;
}

export function Chat({ id }: { id: number }) {
  const { toast, t } = useApp();
  const data = useQuery<AdminTicket>('/admin/support/' + id, { poll: 6000 });
  const [text, setText] = useState('');
  const replies = useQuery<QuickReply[]>('/admin/quick-replies');
  const [editing, setEditing] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [data.data?.messages.length]);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  const c = data.data;
  async function send(value = text) {
    if (!value.trim()) return;
    try { data.set(await api<AdminTicket>(`/admin/support/${id}/reply`, { body: { text: value } })); setText(''); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function close() {
    try { data.set(await api<AdminTicket>(`/admin/support/${id}/close`, { body: {} })); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <>
    <Group>
      <Row href={'#/admin/user/' + c.user_id} icon={<Tile icon="user" tone="blue" />} title={who(c)} sub={`Баланс ${tjs(c.balance)} · язык ${c.lang}`} />
      {c.username && <Row onClick={() => openLink('https://t.me/' + c.username)} icon={<Tile icon="chat" tone="indigo" />} title="Написать в Telegram лично" />}
    </Group>
    <div className="chat chat-wallpaper">
      <ChatMessages messages={c.messages} mine="admin" labels={{ other: 'Покупатель', telegram: 'из Telegram' }} />
      <div ref={end} />
    </div>
    {c.status === 'open' ? <>
      {/* Быстрые ответы: нажал — текст на языке покупателя в поле, можно поправить и отправить */}
      <div className="quick">
        {(replies.data ?? []).map((q, i) => <button key={i} type="button" className="chip" onClick={() => setText(quickText(q, c.lang, c.first_name))}>{q.title}</button>)}
        <button type="button" className="chip" aria-label="Изменить шаблоны" onClick={() => setEditing(true)}><Icon name="pencil" size={16} /></button>
      </div>
      {editing && replies.data && <QuickRepliesEditor list={replies.data} onClose={() => setEditing(false)} saved={(list) => { replies.set(list); setEditing(false); }} />}
      <div className="composer">
        <textarea rows={2} value={text} placeholder="Ответ покупателю…" onChange={(e) => setText(e.target.value)} />
        <button type="button" className="send-btn" aria-label="Отправить" disabled={!text.trim()} onClick={() => void send()}><Icon name="send" /></button>
      </div>
      <Button variant="danger" onClick={close}>Завершить чат</Button>
    </> : <Empty icon="check" title="Чат завершён" />}
  </>;
}

/* ---------- пользователи ---------- */
type UserRow = { id: string; username: string; first_name: string; last_name: string; photo_url: string; blocked: boolean; created_at: string; seen_at: string; balance: number; orders: number };
type Profile = {
  user: UserRow & { lang: string; language_code: string; is_premium: boolean; block_reason: string; admin_note: string };
  balance: number; coins?: number; totals: { topped: number; spent: number };
  topups: { id: string; amount: number; fee: number; pay_amount: number; method_name: string; status: string; reason: string; created_at: string }[];
  orders: (Order & { cost: number; profit: number })[];
  ledger: { id: number; amount: number; kind: string; note: string; created_at: string }[];
  tickets: { id: number; status: string; updated_at: string }[];
};

export function Users() {
  const { lang } = useApp();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => { const timer = setTimeout(() => setQuery(q), 300); return () => clearTimeout(timer); }, [q]);
  const data = useQuery<UserRow[]>('/admin/users?q=' + encodeURIComponent(query));
  return <>
    <Field value={q} onChange={setQ} placeholder="ID, @username или имя" prefix={<Icon name="user" />} />
    {data.error && !data.data ? <ErrorState error={data.error} retry={data.reload} /> : !data.data ? <Skeleton height={300} /> :
      data.data.length ? <Group>{data.data.map((u) => <Row key={u.id} href={'#/admin/user/' + u.id}
        icon={<Avatar id={u.id} url={u.photo_url} className="tile gray avatar-tile" fallback={<Icon name="user" />} />}
        title={<>{who(u)}{u.blocked && <span className="danger-text"> · заблокирован</span>}</>}
        sub={`ID ${u.id} · был ${date(u.seen_at, lang)} · заказов ${u.orders}`} value={tjs(u.balance)} />)}</Group>
        : <Empty icon="users" title="Никого не нашли" />}
  </>;
}

export function UserProfile({ id }: { id: string }) {
  const { lang, toast, t } = useApp();
  const data = useQuery<Profile>('/admin/users/' + id);
  const [adjust, setAdjust] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [reason, setReason] = useState('');
  const [tab, setTab] = useState<'topups' | 'orders' | 'ledger'>('orders');
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={400} />;
  const p = data.data, u = p.user;
  async function block(blocked: boolean) {
    try { data.set(await api<Profile>(`/admin/users/${id}/block`, { body: { blocked, reason } })); setBlocking(false); toast(blocked ? 'Заблокирован' : 'Разблокирован'); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <>
    <div className="profile-head">
      <Avatar id={u.id} url={u.photo_url} fallback={(u.first_name || '?')[0]} />
      <h2 className="t-title">{[u.first_name, u.last_name].filter(Boolean).join(' ') || 'Без имени'}</h2>
      {u.username && <a className="t-sub" href={'https://t.me/' + u.username}>@{u.username}</a>}
      {u.blocked && <Status label="Заблокирован" tone="danger" />}
    </div>
    <div className="stats">
      <div className="stat"><span className="t-foot">Баланс</span><b>{tjs(p.balance)}</b></div>
      <div className="stat"><span className="t-foot">Пополнил всего</span><b>{tjs(p.totals.topped)}</b></div>
      <div className="stat"><span className="t-foot">Потратил</span><b>{tjs(p.totals.spent)}</b></div>
      <div className="stat"><span className="t-foot">Заказов</span><b>{p.orders.length}</b></div>
      <div className="stat"><span className="t-foot">Танга</span><b>{num(p.coins ?? 0)}</b></div>
    </div>
    <ContactUser userId={u.id} username={u.username} name={u.first_name} lang={u.lang} />
    <Group header="Аккаунт" footer="E-mail Telegram не передаёт. Здесь всё, что приходит от Telegram при входе.">
      <Row title="Telegram ID" value={u.id} />
      <Row title="Регистрация" value={date(u.created_at, lang)} />
      <Row title="Последний вход" value={date(u.seen_at, lang)} />
      <Row title="Язык" value={`${u.lang} (${u.language_code || '—'})`} />
      <Row title="Telegram Premium" value={u.is_premium ? 'да' : 'нет'} />
      {u.blocked && <Row title="Причина блокировки" value={u.block_reason || '—'} />}
    </Group>
    <Group>
      <Row onClick={() => setAdjust(true)} icon={<Tile icon="wallet" tone="green" />} title="Начислить / списать" />
      <CoinAdjust id={id} onDone={data.reload} />
      <Row onClick={async () => { try { await api(`/admin/users/${id}/sessions/reset`, { body: {} }); toast('Сессии сброшены'); } catch (error) { toast(errorText(t, error), 'error'); } }}
        icon={<Tile icon="logout" tone="orange" />} title="Сбросить сессии" sub="Выйдет на всех устройствах, войдёт заново через Telegram" />
      <Row onClick={() => u.blocked ? void block(false) : setBlocking(true)} icon={<Tile icon="shield" tone="red" />} title={u.blocked ? 'Разблокировать' : 'Заблокировать'} tone={u.blocked ? undefined : 'danger'} />
      {p.tickets[0] && <Row href={'#/admin/chat/' + p.tickets[0].id} icon={<Tile icon="chat" tone="indigo" />} title="Чат поддержки" sub={p.tickets[0].status === 'open' ? 'открыт' : 'закрыт'} />}
    </Group>
    <NoteCard id={id} note={u.admin_note} />
    <Segmented<'orders' | 'topups' | 'ledger'> value={tab} onChange={setTab} options={[{ value: 'orders', label: `Заказы ${p.orders.length}` }, { value: 'topups', label: `Пополнения ${p.topups.length}` }, { value: 'ledger', label: 'Движения' }]} />
    {tab === 'orders' && (p.orders.length ? <Group>{p.orders.map((o) => <Row key={o.id} icon={kindTile(o.kind)} title={<>№{o.id} · {o.title}</>}
      sub={`${o.kind === 'steam' ? o.recipient : '@' + o.recipient} · ${date(o.created_at, lang)} · прибыль ${tjs(o.profit)}`} trailing={<span style={{ textAlign: 'right' }}><b className="num">{tjs(o.price)}</b><br /><Status status={o.status} /></span>} />)}</Group> : <Empty icon="bag" title="Заказов нет" />)}
    {tab === 'topups' && (p.topups.length ? <Group>{p.topups.map((x) => <Row key={x.id} icon={<Tile icon="receipt" tone="orange" />} title={`${tjs(x.amount)} · ${x.method_name}`}
      sub={`${date(x.created_at, lang)}${x.fee ? ` · перевёл ${tjs(x.pay_amount)}` : ''}${x.reason ? ' · ' + x.reason : ''}`} trailing={<Status status={x.status} />} />)}</Group> : <Empty icon="receipt" title="Пополнений нет" />)}
    {tab === 'ledger' && (p.ledger.length ? <Group>{p.ledger.map((l) => <Row key={l.id} title={{ topup: 'Пополнение', order: 'Покупка', refund: 'Возврат', adjust: 'Корректировка' }[l.kind] ?? l.kind}
      sub={`${date(l.created_at, lang)}${l.note ? ' · ' + l.note : ''}`} value={<span style={{ color: l.amount > 0 ? 'var(--success)' : 'var(--text)' }}>{l.amount > 0 ? '+' : '−'}{tjs(Math.abs(l.amount))}</span>} />)}</Group> : <Empty icon="wallet" title="Движений нет" />)}
    {blocking && <Sheet title="Заблокировать?" onClose={() => setBlocking(false)}>
      <Card><Field label="Причина (видите только вы)" value={reason} onChange={setReason} /></Card>
      <span className="t-foot">Покупатель не сможет пополнять и покупать, но сможет написать в поддержку.</span>
      <Button variant="danger-fill" onClick={() => block(true)}>Заблокировать</Button>
    </Sheet>}
    {adjust && <AdjustSheet id={id} onClose={() => setAdjust(false)} done={(v) => { data.set(v); setAdjust(false); }} />}
  </>;
}

function NoteCard({ id, note }: { id: string; note: string }) {
  const { toast } = useApp();
  const [value, setValue] = useState(note);
  return <Card tight>
    <span className="t-caps">Заметка о покупателе (видите только вы)</span>
    <textarea className="mini-input" style={{ height: 72, padding: 10, resize: 'vertical' }} value={value} onChange={(e) => setValue(e.target.value)} />
    {value !== note && <Button small variant="secondary" onClick={async () => { await api(`/admin/users/${id}/note`, { body: { note: value } }); toast('Сохранено'); }}>Сохранить заметку</Button>}
  </Card>;
}

function AdjustSheet({ id, onClose, done }: { id: string; onClose(): void; done(p: Profile): void }) {
  const { toast, t } = useApp();
  const [sign, setSign] = useState<'+' | '-'>('+');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [key] = useState(newKey);
  const value = parseMoney(amount);
  return <Sheet title="Корректировка баланса" onClose={onClose}>
    <Segmented<'+' | '-'> value={sign} onChange={setSign} options={[{ value: '+', label: 'Начислить' }, { value: '-', label: 'Списать' }]} />
    <Card>
      <Field label="Сумма, TJS" inputMode="decimal" value={amount} onChange={(v) => setAmount(v.replace(/[^\d.,]/g, ''))} />
      <Field label="Причина (увидит покупатель)" value={note} onChange={setNote} placeholder="Бонус, компенсация, вывод на карту…" />
    </Card>
    <Button disabled={!value || !note.trim()} variant={sign === '+' ? 'primary' : 'danger-fill'} onClick={async () => {
      try { done(await api<Profile>(`/admin/users/${id}/adjust`, { body: { amount: sign === '+' ? value : -value!, note, requestKey: key } })); toast('Готово'); }
      catch (error) { toast(errorText(t, error), 'error'); }
    }}>{sign === '+' ? 'Начислить' : 'Списать'} {value ? tjs(value) : ''}</Button>
  </Sheet>;
}

/* ---------- баннеры и реклама ---------- */
type BannerRow = { id: number; title: string; subtitle: string; image: string; link: string; season: string; is_ad: boolean; advertiser: string; starts_at: string | null; ends_at: string | null; active: boolean; position: number; views: number; clicks: number };
const seasonNames: Record<string, string> = { all: 'Всегда', default: 'Обычный', winter: 'Зима / Новый год', spring: 'Весна', summer: 'Лето', autumn: 'Осень' };
const empty: BannerRow = { id: 0, title: '', subtitle: '', image: '/banners/stars.webp', link: '#/stars', season: 'all', is_ad: false, advertiser: '', starts_at: null, ends_at: null, active: true, position: 10, views: 0, clicks: 0 };

export function BannersAdmin() {
  const data = useQuery<BannerRow[]>('/admin/banners');
  const [edit, setEdit] = useState<BannerRow | null>(null);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  return <>
    <Button icon={<Icon name="plus" />} onClick={() => setEdit(empty)}>Новый баннер</Button>
    <Group footer="Рекламные баннеры подписываются «Реклама · рекламодатель» и показываются только в выбранный период. Клики считаются автоматически.">
      {data.data.map((b) => <Row key={b.id} onClick={() => setEdit(b)}
        icon={<span className="tile" style={{ width: 54, height: 30, borderRadius: 8 }}><img src={b.image} alt="" style={{ objectFit: 'cover' }} /></span>}
        title={<>{b.title || 'Без заголовка'}{b.is_ad && <span className="t-foot"> · реклама</span>}</>}
        sub={`${seasonNames[b.season]} · кликов ${b.clicks}${b.ends_at ? ' · до ' + new Date(b.ends_at).toLocaleDateString('ru-RU') : ''}`}
        trailing={<Status label={b.active ? 'Вкл' : 'Выкл'} tone={b.active ? 'success' : 'neutral'} />} />)}
    </Group>
    {edit && <BannerSheet banner={edit} onClose={() => setEdit(null)} saved={(list) => { data.set(list); setEdit(null); }} />}
  </>;
}

const dateInput = (iso: string | null) => iso ? new Date(iso).toISOString().slice(0, 10) : '';

function BannerSheet({ banner, onClose, saved }: { banner: BannerRow; onClose(): void; saved(list: BannerRow[]): void }) {
  const { toast, t } = useApp();
  const [b, setB] = useState(banner);
  const set = (patch: Partial<BannerRow>) => setB({ ...b, ...patch });
  async function upload(file?: File) {
    if (!file) return;
    try { const { url } = await api<{ url: string }>('/admin/media', { raw: file }); set({ image: url }); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function save() {
    try { saved(await api<BannerRow[]>(b.id ? '/admin/banners/' + b.id : '/admin/banners', { method: b.id ? 'PUT' : 'POST', body: b })); toast(t.saved); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <Sheet title={b.id ? 'Баннер' : 'Новый баннер'} onClose={onClose}>
    <div className="banner" style={{ flex: 'none' }}><img src={b.image} alt="" />{b.is_ad && <span className="banner-ad">{t.ad} · {b.advertiser}</span>}
      <span className="banner-text"><b>{b.title}</b><span>{b.subtitle}</span></span></div>
    <label className="btn secondary" style={{ position: 'relative' }}><Icon name="upload" />Загрузить картинку 2:1
      <input type="file" accept="image/*" style={{ position: 'absolute', inset: 0, opacity: 0 }} onChange={(e) => void upload(e.target.files?.[0])} /></label>
    <Card>
      <Field label="Заголовок" value={b.title} onChange={(v) => set({ title: v })} />
      <Field label="Подзаголовок" value={b.subtitle} onChange={(v) => set({ subtitle: v })} />
      <Field label="Ссылка" value={b.link} onChange={(v) => set({ link: v.trim() })} hint="#/stars, #/premium, #/steam, #/wallet/topup или https://…" />
      <span className="t-caps">Когда показывать</span>
      <div className="chips">{Object.entries(seasonNames).map(([k, v]) => <button key={k} type="button" className="chip" aria-pressed={b.season === k} onClick={() => set({ season: k })}>{v}</button>)}</div>
      <div className="card-row"><span>Показывать</span><Switch label="Активен" checked={b.active} onChange={(v) => set({ active: v })} /></div>
      <div className="card-row"><span>Это реклама</span><Switch label="Реклама" checked={b.is_ad} onChange={(v) => set({ is_ad: v })} /></div>
      {b.is_ad && <Field label="Рекламодатель" value={b.advertiser} onChange={(v) => set({ advertiser: v })} />}
      <div className="btn-row">
        <label className="field"><span className="t-caps">С даты</span><input className="mini-input" type="date" value={dateInput(b.starts_at)} onChange={(e) => set({ starts_at: e.target.value ? new Date(e.target.value).toISOString() : null })} /></label>
        <label className="field"><span className="t-caps">По дату</span><input className="mini-input" type="date" value={dateInput(b.ends_at)} onChange={(e) => set({ ends_at: e.target.value ? new Date(e.target.value + 'T23:59:59').toISOString() : null })} /></label>
      </div>
      <Field label="Порядок" inputMode="numeric" value={String(b.position)} onChange={(v) => set({ position: Number(v.replace(/\D/g, '')) || 0 })} />
    </Card>
    <Button onClick={save}>{t.save}</Button>
  </Sheet>;
}

/* ---------- оформление и режимы ---------- */
const sellerOf = (s: AppConfig) => s.seller ?? { name: '', inn: '', city: '' };
const contactsOf = (s: AppConfig) => s.contacts ?? { email: '', telegram: '', channel: '', instagram: '', tiktok: '' };
const seasonsList: { value: Season; label: string; hint: string }[] = [
  { value: 'default', label: 'Обычный', hint: 'Чистый стиль без украшений' },
  { value: 'winter', label: 'Новогодний', hint: 'Снег, гирлянда, снежная шапка на балансе' },
  { value: 'spring', label: 'Весна', hint: 'Лепестки сакуры' },
  { value: 'summer', label: 'Лето', hint: 'Мягкие золотые искры' },
  { value: 'autumn', label: 'Осень', hint: 'Падающие листья' },
];

export function AppSettingsForm() {
  const { toast, t, reloadMe } = useApp();
  const data = useQuery<AppConfig & { supportGreeting: string }>('/admin/app');
  const [s, setS] = useState<(AppConfig & { supportGreeting: string }) | null>(null);
  useEffect(() => { if (data.data && !s) setS(data.data); }, [data.data, s]);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!s) return <Skeleton height={300} />;
  async function save(next = s!) {
    try { setS(await api('/admin/app', { method: 'PUT', body: next })); toast(t.saved); reloadMe(); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <>
    <Group header="Стиль для всех покупателей">
      {seasonsList.map((x) => <Row key={x.value} title={x.label} sub={x.hint} selected={s.season === x.value} onClick={() => void save({ ...s, season: x.value })} />)}
    </Group>
    <Group footer="Если выключить — останутся только баннеры и цвета сезона, без падающих частиц. Покупатель также может выключить анимации у себя в профиле.">
      <Row title="Анимации (снег, листья…)" trailing={<Switch label="Анимации" checked={s.effects} onChange={(v) => void save({ ...s, effects: v })} />} />
    </Group>
    <Group header="Режим обслуживания" footer="Покупатели увидят экран «Технические работы»: покупки и пополнения закрыты, поддержка работает. Вы как админ пользуетесь магазином как обычно.">
      <Row icon={<Tile icon="settings" tone={s.maintenance ? 'red' : 'gray'} />} title="Обслуживание" sub={s.maintenance ? 'Включено' : 'Выключено'}
        trailing={<Switch label="Обслуживание" checked={s.maintenance} onChange={(v) => void save({ ...s, maintenance: v })} />} />
    </Group>
    <Card>
      <span className="t-headline">Продавец (для правил и подвала)</span>
      <Field label="ФИО или название ИП / ООО" value={s.seller?.name ?? ''} onChange={(v) => setS({ ...s, seller: { ...sellerOf(s), name: v } })} placeholder="ИП Иванов Иван Иванович" />
      <div className="btn-row">
        <Field label="ИНН" value={s.seller?.inn ?? ''} onChange={(v) => setS({ ...s, seller: { ...sellerOf(s), inn: v.replace(/\D/g, '') } })} inputMode="numeric" />
        <Field label="Город" value={s.seller?.city ?? ''} onChange={(v) => setS({ ...s, seller: { ...sellerOf(s), city: v } })} placeholder="Душанбе" />
      </div>
      <span className="t-foot">Подставляется в «Правила и оферта» (раздел «Продавец») и в подвал. Пока пусто — там написано, что данные будут опубликованы.</span>
      <Button variant="secondary" onClick={() => save()}>{t.save}</Button>
    </Card>
    <Card>
      <span className="t-headline">Обязательная подписка</span>
      <Field label="Канал (username без @)" value={s.requiredChannel ?? ''} onChange={(v) => setS({ ...s, requiredChannel: v.trim().replace(/^@|^https:\/\/t\.me\//g, '') })} prefix={<Icon name="at" />}
        hint="Без подписки нельзя купить и пополнить — в боте и в приложении. Пусто — не требовать. Бот должен быть админом канала, иначе проверка пропускается." />
      <Button variant="secondary" onClick={() => save()}>{t.save}</Button>
    </Card>
    <Card>
      <span className="t-headline">Контакты в подвале</span>
      <Field label="Почта" value={s.contacts?.email ?? ''} onChange={(v) => setS({ ...s, contacts: { ...contactsOf(s), email: v.trim() } })} inputMode="text" />
      <Field label="Telegram поддержки" value={s.contacts?.telegram ?? ''} onChange={(v) => setS({ ...s, contacts: { ...contactsOf(s), telegram: v.trim().replace(/^@/, '') } })} prefix={<Icon name="at" />} />
      <Field label="Канал Telegram (ссылка)" value={s.contacts?.channel ?? ''} onChange={(v) => setS({ ...s, contacts: { ...contactsOf(s), channel: v.trim() } })} placeholder="https://t.me/…" />
      <Field label="Instagram (ссылка)" value={s.contacts?.instagram ?? ''} onChange={(v) => setS({ ...s, contacts: { ...contactsOf(s), instagram: v.trim() } })} placeholder="https://instagram.com/…" />
      <Field label="TikTok (ссылка)" value={s.contacts?.tiktok ?? ''} onChange={(v) => setS({ ...s, contacts: { ...contactsOf(s), tiktok: v.trim() } })} placeholder="https://tiktok.com/@…" />
      <Button variant="secondary" onClick={() => save()}>{t.save}</Button>
    </Card>
    <Card>
      <Field label="Текст на экране обслуживания" value={s.maintenanceText} onChange={(v) => setS({ ...s, maintenanceText: v })} placeholder={t.maintenanceText} />
      <Field label="Приветствие помощника поддержки" value={s.supportGreeting} onChange={(v) => setS({ ...s, supportGreeting: v })} placeholder={t.supportHello} />
      <Button variant="secondary" onClick={() => save()}>{t.save}</Button>
    </Card>
    <Button variant="plain" onClick={() => go('admin/banners')}>Баннеры и реклама →</Button>
  </>;
}

/* ---------- отзывы ---------- */
type ReviewRow = { id: number; order_id: number; user_id: string; first_name: string; username: string; rating: number; text: string; title: string; hidden: boolean; admin_reply: string; created_at: string };

export function ReviewsAdmin() {
  const { lang } = useApp();
  const data = useQuery<ReviewRow[]>('/admin/reviews');
  const [edit, setEdit] = useState<ReviewRow | null>(null);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  return <>
    {data.data.length ? <Group footer="Скрывайте только спам и оскорбления. Честные плохие отзывы лучше не скрывать, а ответить на них — так магазину больше доверяют.">
      {data.data.map((r) => <Row key={r.id} onClick={() => setEdit(r)} icon={<Tile icon="star" tone={r.rating >= 4 ? 'star' : 'red'} />}
        title={<>{'★'.repeat(r.rating)}<span className="t-foot">{'★'.repeat(5 - r.rating)}</span> · {r.title}</>}
        sub={<>{r.text || 'без текста'}<br />{who(r)} · {date(r.created_at, lang)}{r.admin_reply ? ' · есть ответ' : ''}</>}
        trailing={<Status label={r.hidden ? 'Скрыт' : 'Виден'} tone={r.hidden ? 'neutral' : 'success'} />} />)}
    </Group> : <Empty icon="star" title="Отзывов пока нет" />}
    {edit && <ReviewEdit review={edit} onClose={() => setEdit(null)} saved={(list) => { data.set(list); setEdit(null); }} />}
  </>;
}

function ReviewEdit({ review, onClose, saved }: { review: ReviewRow; onClose(): void; saved(list: ReviewRow[]): void }) {
  const { toast, t } = useApp();
  const [reply, setReply] = useState(review.admin_reply);
  const [hidden, setHidden] = useState(review.hidden);
  async function save() {
    try { saved(await api<ReviewRow[]>('/admin/reviews/' + review.id, { method: 'PUT', body: { hidden, admin_reply: reply } })); toast(t.saved); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <Sheet title={'★'.repeat(review.rating) + ' · ' + review.title} onClose={onClose}>
    <Card tight><span className="t-body">{review.text || 'Без текста'}</span><span className="t-foot">{who(review)} · заказ №{review.order_id}</span></Card>
    <label className="field"><span className="t-caps">Ответ магазина (виден всем)</span>
      <textarea className="review-input" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Спасибо за покупку!" /></label>
    <Group><Row title="Скрыть отзыв" sub="Только для спама и оскорблений" trailing={<Switch label="Скрыть" checked={hidden} onChange={setHidden} />} /></Group>
    <Button onClick={save}>{t.save}</Button>
  </Sheet>;
}
