/** Админка: танга (настройки, статистика, задания), розыгрыши и ручное начисление танга покупателю. */
import { useState } from 'react';
import { api, newKey } from '../lib/api';
import { date, num } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { Button, Card, Empty, ErrorState, Field, Group, Notice, Row, Segmented, Sheet, Skeleton, Status, Switch, Tile, errorText, useApp } from '../ui';
import type { Giveaway } from './Coins';

type Settings = { leaderPrizes: number[]; enabled: boolean; cashbackBps: number; maxSpendBps: number; checkin: number[]; referrerReward: number; inviteeReward: number; referralMinOrder: number; reviewReward: number; expireDays: number };
type Task = { id: number; channel: string; title: string; title_tj: string; title_en: string; reward: number; sponsor: string; active: boolean; position: number; claimed: number };
type Data = { settings: Settings; stats: { issued: number; spent: number; expired: number; outstanding: number; checkins_today: number; referred: number }; tasks: Task[]; giveaways: Giveaway[] };

const int = (v: string) => (/^\d{1,9}$/.test(v) ? Number(v) : NaN);

export function CoinsAdmin() {
  const { t, toast } = useApp();
  const data = useQuery<Data>('/admin/coins');
  const [tab, setTab] = useState<'giveaways' | 'tasks' | 'settings'>('giveaways');
  const [task, setTask] = useState<Partial<Task> | null>(null);
  const [newGiveaway, setNewGiveaway] = useState(false);
  const [cancel, setCancel] = useState<Giveaway | null>(null);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={400} />;
  const d = data.data;
  const act = async (path: string, ok: string) => { try { await api(path, { body: {} }); toast(ok); data.reload(); } catch (error) { toast(errorText(t, error), 'error'); } };
  return <>
    <div className="stats">
      <div className="stat"><span className="t-foot">Выдано</span><b>{num(Number(d.stats.issued))}</b></div>
      <div className="stat"><span className="t-foot">Потрачено скидкой</span><b>{num(Number(d.stats.spent))}</b></div>
      <div className="stat"><span className="t-foot">На руках (долг)</span><b>{num(Number(d.stats.outstanding))}</b></div>
      <div className="stat"><span className="t-foot">Входов сегодня</span><b>{d.stats.checkins_today}</b></div>
    </div>
    <span className="t-foot">1 танга = 1 дирам скидки. «На руках» — сколько скидок вы ещё должны покупателям. Приглашено по ссылкам: {d.stats.referred}. Сгорело: {num(Number(d.stats.expired))}.</span>
    <Segmented<'giveaways' | 'tasks' | 'settings'> value={tab} onChange={setTab} options={[{ value: 'giveaways', label: 'Розыгрыши' }, { value: 'tasks', label: 'Задания' }, { value: 'settings', label: 'Правила' }]} />

    {tab === 'giveaways' && <>
      <Button onClick={() => setNewGiveaway(true)}>Новый розыгрыш</Button>
      {d.giveaways.length ? <Group>{d.giveaways.map((g) => {
        const ended = new Date(g.ends_at).getTime() <= Date.now();
        return <Row key={g.id} icon={<Tile img="/brand/tanga/golden-ticket.webp" tone="plain" />} title={g.title}
          sub={`${g.prize} · до ${date(g.ends_at, 'ru')} · билетов ${g.tickets}, участников ${g.participants}${g.winners.length ? ' · победители: ' + g.winners.map((w) => w.name).join(', ') : ''}`}
          trailing={g.status === 'active'
            ? (ended ? <Button small onClick={() => act(`/admin/giveaways/${g.id}/draw`, 'Победители выбраны и получили сообщение')}>Разыграть</Button>
              : <Button small variant="danger" onClick={() => setCancel(g)}>Отменить</Button>)
            : <Status tone={g.status === 'drawn' ? 'success' : 'neutral'} label={g.status === 'drawn' ? 'Разыгран' : 'Отменён'} />} />;
      })}</Group> : <Empty icon="ticket" title="Розыгрышей ещё не было" />}
      <Notice icon="info">Бесплатный билет — каждому подписчику канала. Дополнительные — только за заработанные танга. Не продавайте билеты за деньги: это уже платная лотерея.</Notice>
    </>}

    {tab === 'tasks' && <>
      <Button onClick={() => setTask({ channel: '', title: '', title_tj: '', title_en: '', reward: 50, sponsor: '', active: true, position: 10 })}>Новое задание</Button>
      <Group footer="Задание засчитывается, только если Telegram подтвердил подписку. Бот должен быть админом этого канала. Спонсорские задания — отличный способ заработать: берите плату за подписчиков.">
        {d.tasks.map((x) => <Row key={x.id} onClick={() => setTask(x)} icon={<Tile img="/catalog/icons/telegram.webp" tone="plain" />} title={x.title}
          sub={`@${x.channel}${x.sponsor ? ' · спонсор ' + x.sponsor : ''} · выполнили ${x.claimed}`} value={x.active ? `+${x.reward}` : 'выкл.'} />)}
      </Group>
    </>}

    {tab === 'settings' && <SettingsForm initial={d.settings} saved={() => data.reload()} />}

    {cancel && <Sheet title="Отменить розыгрыш?" onClose={() => setCancel(null)}>
      <span className="t-sub">«{cancel.title}» — участники увидят, что розыгрыш отменён. Билеты, купленные за танга, вернутся на баланс танга.</span>
      <Button variant="danger-fill" onClick={async () => { await act(`/admin/giveaways/${cancel.id}/cancel`, 'Отменён'); setCancel(null); }}>Отменить розыгрыш</Button>
    </Sheet>}
    {task && <TaskSheet task={task} onClose={() => setTask(null)} saved={() => { setTask(null); data.reload(); }} />}
    {newGiveaway && <GiveawaySheet onClose={() => setNewGiveaway(false)} saved={() => { setNewGiveaway(false); data.reload(); }} />}
  </>;
}

function SettingsForm({ initial, saved }: { initial: Settings; saved(): void }) {
  const { t, toast } = useApp();
  const [s, setS] = useState(initial);
  const [f, setF] = useState({
    cashback: String(initial.cashbackBps / 100), maxSpend: String(initial.maxSpendBps / 100), checkin: initial.checkin.join(' '),
    referrer: String(initial.referrerReward), invitee: String(initial.inviteeReward), minOrder: String(initial.referralMinOrder / 100),
    review: String(initial.reviewReward), expire: String(initial.expireDays), leaders: (initial.leaderPrizes ?? [1000, 500, 250]).join(' '),
  });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const checkin = f.checkin.trim().split(/[\s,]+/).map(int);
  const leaders = f.leaders.trim().split(/[\s,]+/).map(int);
  const value: Settings = {
    enabled: s.enabled, cashbackBps: Math.round(Number(f.cashback.replace(',', '.')) * 100), maxSpendBps: Math.round(Number(f.maxSpend.replace(',', '.')) * 100),
    checkin, referrerReward: int(f.referrer), inviteeReward: int(f.invitee), referralMinOrder: Math.round(Number(f.minOrder.replace(',', '.')) * 100),
    reviewReward: int(f.review), expireDays: int(f.expire), leaderPrizes: leaders,
  };
  const ok = checkin.length === 7 && checkin.every((n) => !isNaN(n)) && leaders.length === 3 && leaders.every((n) => !isNaN(n)) && Object.values(value).every((v) => typeof v !== 'number' || (isFinite(v) && v >= 0));
  return <>
    <Group><Row title="Танга включены" sub="Выключите — кешбэк и вход не начисляются, скидка недоступна" trailing={<Switch checked={s.enabled} label="Танга" onChange={(v) => setS({ ...s, enabled: v })} />} /></Group>
    <Card>
      <Field label="Кешбэк, %" inputMode="decimal" value={f.cashback} onChange={set('cashback')} hint="С оплаченной деньгами части, после выполнения заказа" />
      <Field label="Скидка танга — максимум, % цены" inputMode="decimal" value={f.maxSpend} onChange={set('maxSpend')} hint="Сервер всё равно не даст скидку ниже минимальной прибыли" />
      <Field label="Ежедневный вход: 7 наград через пробел" value={f.checkin} onChange={set('checkin')} hint="Например: 2 2 3 3 4 5 30" error={checkin.length !== 7 && 'Нужно ровно 7 чисел'} />
      <Field label="Пригласившему, танга" inputMode="numeric" value={f.referrer} onChange={set('referrer')} />
      <Field label="Приглашённому, танга" inputMode="numeric" value={f.invitee} onChange={set('invitee')} />
      <Field label="Первый заказ друга от, TJS" inputMode="decimal" value={f.minOrder} onChange={set('minOrder')} />
      <Field label="За отзыв, танга" inputMode="numeric" value={f.review} onChange={set('review')} />
      <Field label="Сгорают через, дней без движения" inputMode="numeric" value={f.expire} onChange={set('expire')} />
      <Field label="Призы таблицы лидеров (1, 2, 3 место), танга" value={f.leaders} onChange={set('leaders')} hint="За приглашения месяца, выплата 1-го числа автоматически" error={leaders.length !== 3 && 'Нужно 3 числа'} />
    </Card>
    <Button disabled={!ok} onClick={async () => { try { await api('/admin/coins/settings', { method: 'PUT', body: value }); toast('Сохранено'); saved(); } catch (error) { toast(errorText(t, error), 'error'); } }}>Сохранить правила</Button>
  </>;
}

function TaskSheet({ task, onClose, saved }: { task: Partial<Task>; onClose(): void; saved(): void }) {
  const { t, toast } = useApp();
  const [x, setX] = useState({ ...task, reward: String(task.reward ?? 50) } as Omit<Task, 'reward'> & { reward: string });
  const set = (k: keyof typeof x) => (v: string) => setX({ ...x, [k]: v });
  return <Sheet title={task.id ? 'Задание' : 'Новое задание'} onClose={onClose}>
    <Card>
      <Field label="Канал (username)" prefix="@" value={x.channel ?? ''} onChange={set('channel')} placeholder="DukonchaTJ" />
      <Field label="Название (рус)" value={x.title ?? ''} onChange={set('title')} placeholder="Подписаться на канал партнёра" />
      <Field label="Название (тоҷ)" value={x.title_tj ?? ''} onChange={set('title_tj')} />
      <Field label="Название (eng)" value={x.title_en ?? ''} onChange={set('title_en')} />
      <Field label="Награда, танга" inputMode="numeric" value={x.reward} onChange={set('reward')} />
      <Field label="Спонсор (видят покупатели)" value={x.sponsor ?? ''} onChange={set('sponsor')} />
    </Card>
    <Group><Row title="Показывать" trailing={<Switch checked={x.active !== false} label="Активно" onChange={(v) => setX({ ...x, active: v })} />} /></Group>
    <Button onClick={async () => {
      try { await api(task.id ? `/admin/coins/tasks/${task.id}` : '/admin/coins/tasks', { method: task.id ? 'PUT' : 'POST', body: { ...x, reward: int(x.reward) } }); toast('Сохранено'); saved(); }
      catch (error) { toast(errorText(t, error), 'error'); }
    }}>Сохранить</Button>
  </Sheet>;
}

function GiveawaySheet({ onClose, saved }: { onClose(): void; saved(): void }) {
  const { t, toast } = useApp();
  const tomorrow = new Date(Date.now() + 3 * 86_400_000); tomorrow.setMinutes(0, 0, 0);
  const local = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  const [g, setG] = useState({ title: '', title_tj: '', title_en: '', prize: '', prize_tj: '', prize_en: '', sponsor: '', ends: local(tomorrow), winners: '1', price: '100', max: '10', coins: '0', free: true });
  const set = (k: keyof typeof g) => (v: string) => setG({ ...g, [k]: v });
  return <Sheet title="Новый розыгрыш" onClose={onClose}>
    <Card>
      <Field label="Название (рус)" value={g.title} onChange={set('title')} placeholder="Новогодний розыгрыш" />
      <Field label="Название (тоҷ)" value={g.title_tj} onChange={set('title_tj')} />
      <Field label="Название (eng)" value={g.title_en} onChange={set('title_en')} />
      <Field label="Приз (рус)" value={g.prize} onChange={set('prize')} placeholder="Telegram Premium на 3 месяца" />
      <Field label="Приз (тоҷ)" value={g.prize_tj} onChange={set('prize_tj')} />
      <Field label="Приз (eng)" value={g.prize_en} onChange={set('prize_en')} />
      <label className="field"><span className="field-label"><span className="t-caps">Окончание</span></span>
        <span className="field-box"><input type="datetime-local" value={g.ends} onChange={(e) => set('ends')(e.target.value)} /></span></label>
      <Field label="Победителей" inputMode="numeric" value={g.winners} onChange={set('winners')} />
      <Field label="Цена доп. билета, танга (0 — нельзя)" inputMode="numeric" value={g.price} onChange={set('price')} />
      <Field label="Максимум доп. билетов на человека" inputMode="numeric" value={g.max} onChange={set('max')} />
      <Field label="Приз в танга каждому победителю (0 — нет)" inputMode="numeric" value={g.coins} onChange={set('coins')} hint="Начисляется автоматически. Остальные призы вручаете сами." />
      <Field label="Спонсор (если есть)" value={g.sponsor} onChange={set('sponsor')} />
    </Card>
    <Group><Row title="Бесплатный билет подписчикам" trailing={<Switch checked={g.free} label="Бесплатно" onChange={(v) => setG({ ...g, free: v })} />} /></Group>
    <span className="t-foot">При создании сервер загадывает секретное число и сразу показывает покупателям его отпечаток. После окончания нажмите «Разыграть» — победители выбираются по этому числу, их нельзя подобрать вручную.</span>
    <Button disabled={!g.title.trim() || !g.prize.trim()} onClick={async () => {
      try {
        await api('/admin/giveaways', { body: { title: g.title, title_tj: g.title_tj, title_en: g.title_en, prize: g.prize, prize_tj: g.prize_tj, prize_en: g.prize_en, sponsor: g.sponsor,
          ends_at: new Date(g.ends).toISOString(), winners_count: int(g.winners), ticket_price: int(g.price), max_tickets: int(g.max), prize_coins: int(g.coins), free_ticket: g.free } });
        toast('Розыгрыш запущен'); saved();
      } catch (error) { toast(errorText(t, error), 'error'); }
    }}>Запустить</Button>
  </Sheet>;
}

/** Строка и лист «Танга» в профиле покупателя (админ). */
export function CoinAdjust({ id, onDone }: { id: string; onDone(): void }) {
  const { t, toast } = useApp();
  const [open, setOpen] = useState(false);
  const [sign, setSign] = useState<'+' | '-'>('+');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [key, setKey] = useState(newKey);
  const value = int(amount);
  return <>
    <Row onClick={() => setOpen(true)} icon={<Tile img="/brand/tanga/coin.svg" tone="plain" />} title="Танга: начислить / списать" />
    {open && <Sheet title="Танга" onClose={() => setOpen(false)}>
      <Segmented<'+' | '-'> value={sign} onChange={setSign} options={[{ value: '+', label: 'Начислить' }, { value: '-', label: 'Списать' }]} />
      <Card>
        <Field label="Сколько танга" inputMode="numeric" value={amount} onChange={(v) => setAmount(v.replace(/\D/g, ''))} />
        <Field label="Причина (увидит покупатель)" value={note} onChange={setNote} placeholder="Подарок, компенсация…" />
      </Card>
      <Button disabled={!value || !note.trim()} variant={sign === '+' ? 'primary' : 'danger-fill'} onClick={async () => {
        try { await api(`/admin/users/${id}/coins`, { body: { amount: sign === '+' ? value : -value, note, requestKey: key } }); setKey(newKey()); toast('Готово'); setOpen(false); onDone(); }
        catch (error) { toast(errorText(t, error), 'error'); }
      }}>{sign === '+' ? 'Начислить' : 'Списать'} {value ? num(value) : ''}</Button>
    </Sheet>}
  </>;
}
