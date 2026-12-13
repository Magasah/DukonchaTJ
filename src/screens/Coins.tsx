/**
 * Танга (бонусные монеты), ежедневный вход, приглашения, задания и розыгрыши.
 * Все суммы считает сервер; здесь только показ и кнопки с ключом запроса.
 */
import { useEffect, useState } from 'react';
import { api, newKey } from '../lib/api';
import { fill } from '../i18n';
import { date, num, tjs } from '../lib/format';
import { invalidate, useQuery } from '../lib/hooks';
import { haptic, openLink } from '../lib/telegram';
import { BatteryCard, COIN, CoinAmount } from './CoinsRow';
import { Button, Card, CopyButton, Empty, ErrorState, Group, Icon, Row, Screen, Skeleton, Segmented, Status, Tile, errorText, useApp } from '../ui';

type Rules = { cashbackBps: number; feeFixed: number; feeBps: number; referrerReward: number; inviteeReward: number; referralMinOrder: number; reviewReward: number; expireDays: number };
type Overview = {
  balance: number; charges: number; enabled: boolean; expiresAt: string | null; rules: Rules;
  checkin: { done: boolean; streak: number; rewards: number[] };
  referral: { code: string; invited: number; bought: number; earned: number };
  tasks: { id: number; channel: string; title: string; title_tj: string; title_en: string; reward: number; sponsor: string; done: boolean }[];
  history: { id: number; amount: number; kind: string; note: string; created_at: string }[];
};
export type Giveaway = {
  id: number; title: string; title_tj: string; title_en: string; prize: string; prize_tj: string; prize_en: string; image: string; sponsor: string;
  ends_at: string; winners_count: number; free_ticket: boolean; ticket_price: number; max_tickets: number; status: 'active' | 'drawn' | 'cancelled';
  seed_hash: string; seed: string | null; winners: { name: string }[]; tickets: number; participants: number; mine: number; has_free?: boolean;
  entries?: { name: string; tickets: number; me: boolean }[];
};

const pct = (bps: number) => `${bps / 100}%`;

/** Всплывающая награда «+N танга» поверх экрана. */
function RewardPop({ n, onDone }: { n: number; onDone(): void }) {
  const { t } = useApp();
  useEffect(() => { const timer = setTimeout(onDone, 1600); return () => clearTimeout(timer); }, [onDone]);
  return <div className="reward-pop" role="status" onClick={onDone}>
    <img src="/brand/tanga/reward-burst.webp" alt="" />
    <span className="t-title">{fill(t.gotCoins, { n: num(n) })}</span>
  </div>;
}

function useTitle() {
  const { lang } = useApp();
  return (x: { title: string; title_tj: string; title_en: string }) => (lang === 'tj' && x.title_tj) || (lang === 'en' && x.title_en) || x.title;
}

/* ---------- #/coins ---------- */
export function CoinsScreen() {
  const { t, lang, me, reloadMe, toast } = useApp();
  const data = useQuery<Overview>('/coins');
  const giveaways = useQuery<Giveaway[]>('/giveaways');
  const [pop, setPop] = useState(0);
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const title = useTitle();
  if (data.error && !data.data) return <Screen title={t.coinsTitle} back=""><ErrorState error={data.error} retry={data.reload} /></Screen>;
  if (!data.data) return <Screen title={t.coinsTitle} back=""><Skeleton height={150} /><Skeleton height={180} /><Skeleton height={220} /></Screen>;
  const d = data.data, r = d.rules;
  const link = me.botUsername ? `https://t.me/${me.botUsername}?start=${d.referral.code}` : '';
  const active = (giveaways.data ?? []).filter((g) => g.status === 'active').length;
  // Неделя серии: сколько дней уже забрано и какой день забирается сейчас (7-й — большой бонус).
  const cycle = d.checkin.streak % 7;
  const doneDays = d.checkin.done ? (cycle === 0 && d.checkin.streak > 0 ? 7 : cycle) : cycle;
  const todayReward = d.checkin.rewards[cycle];

  async function claimCheckin() {
    try {
      const res = await api<{ already: boolean; reward: number }>('/coins/checkin', { body: {} });
      if (res.reward) { haptic.ok(); setPop(res.reward); }
      data.reload(); reloadMe();
    } catch (error) { haptic.error(); toast(errorText(t, error), 'error'); }
  }
  async function claimTask(id: number) {
    try {
      const res = await api<{ reward: number }>(`/coins/tasks/${id}/claim`, { body: {} });
      if (res.reward) { haptic.ok(); setPop(res.reward); }
      data.reload(); reloadMe();
    } catch (error) { haptic.error(); toast(errorText(t, error), 'error'); }
  }
  function share() {
    haptic.tap();
    openLink(`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(t.inviteMessage)}`);
  }

  return <Screen title={t.coinsTitle} back="">
    {pop > 0 && <RewardPop n={pop} onDone={() => setPop(0)} />}
    <div className="coin-hero">
      <img className="coin-hero-img" src={COIN} alt="" />
      <div className="grow">
        <span className="t-foot">{t.coinsLead}</span>
        <span className="t-money num">{num(d.balance)} <small>{t.tanga}</small></span>
      </div>
    </div>
    {r.feeFixed > 0 && <BatteryCard charges={d.charges} />}
    {d.expiresAt && <span className="t-foot" style={{ marginTop: -16 }}>{fill(t.expiresOn, { date: date(d.expiresAt, lang) })}</span>}

    {/* ежедневный вход */}
    <Card>
      <div className="card-row">
        <div><div className="t-headline">{t.checkinTitle}</div><div className="t-foot">{fill(t.streakText, { n: d.checkin.streak })}</div></div>
        <img className="art-sm" src="/brand/tanga/streak-flame.webp" alt="" />
      </div>
      <div className="streak-row">{d.checkin.rewards.map((n, i) => {
        const done = i < doneDays;
        const now = !d.checkin.done && i === cycle;
        return <span key={i} className={'streak-day' + (done ? ' done' : '') + (now ? ' now' : '') + (i === 6 ? ' big' : '')}>
          <img src={COIN} alt="" /><b className="num">{n}</b><small>{fill(t.checkinDay, { n: i + 1 })}</small>
        </span>;
      })}</div>
      {d.checkin.done
        ? <Button variant="secondary" disabled icon={<Icon name="check" />}>{t.checkinDone}</Button>
        : <Button onClick={claimCheckin} icon={<Icon name="coin" />}>{fill(t.checkinBtn, { n: todayReward })}</Button>}
    </Card>

    {/* розыгрыши */}
    <Group>
      <Row href="#/giveaways" icon={<Tile img="/brand/tanga/golden-ticket.webp" tone="plain" />} title={t.giveawaysTitle}
        sub={active ? t.joinFree : t.giveawaysEmpty} value={active ? String(active) : undefined} />
    </Group>

    <Group>
      <Row href="#/leaders" icon={<Tile img="/brand/tanga/trophy.webp" tone="plain" />} title={t.leadersTitle} sub={t.leadersInvites + ' · ' + t.leadersCoins} />
    </Group>

    {/* приглашения */}
    {link && <Card>
      <img className="card-banner" src="/brand/tanga/banner-referral.webp" alt="" />
      <div className="t-headline">{t.inviteTitle}</div>
      <span className="t-sub">{fill(t.inviteText, { friend: num(r.inviteeReward) + ' ' + t.tanga, you: num(r.referrerReward), min: tjs(r.referralMinOrder) })}</span>
      <div className="link-box"><span className="num">{link.replace('https://', '')}</span><CopyButton text={link} /></div>
      <span className="t-foot">{fill(t.invitedStats, { n: d.referral.invited, b: d.referral.bought, coins: num(d.referral.earned) })}</span>
      <Button variant="secondary" onClick={share} icon={<Icon name="users" />}>{t.inviteShare}</Button>
    </Card>}

    {/* задания */}
    {d.tasks.length > 0 && <Group header={t.tasksTitle}>
      {d.tasks.map((task) => <Row key={task.id} icon={<Tile img="/catalog/icons/telegram.webp" tone="plain" />}
        title={title(task)} sub={task.sponsor ? fill(t.sponsorBy, { name: task.sponsor }) : '@' + task.channel}
        trailing={task.done ? <span className="coin-done"><Icon name="check" size={18} />{t.taskDone}</span>
          : opened.has(task.id)
            ? <Button small onClick={() => claimTask(task.id)}>{t.taskCheck}</Button>
            : <Button small variant="secondary" onClick={() => { openLink('https://t.me/' + task.channel); setOpened(new Set(opened).add(task.id)); }}>
              <CoinAmount n={task.reward} sign /></Button>} />)}
    </Group>}

    <Group header={t.howTitle}>
      <Row icon={<Tile icon="bag" tone="green" />} title={fill(t.coinHow1, { pct: pct(r.cashbackBps) })} />
      <Row icon={<Tile icon="coin" tone="green" />} title={fill(t.coinHow2, { fee: tjs(r.feeFixed) + (r.feeBps ? ' + ' + pct(r.feeBps) : '') })} />
      {r.reviewReward > 0 && <Row icon={<Tile icon="star" tone="star" />} title={fill(t.coinHow5, { n: r.reviewReward })} />}
      <Row icon={<Tile icon="shield" tone="indigo" />} title={t.coinHow3} />
      <Row icon={<Tile icon="clock" tone="gray" />} title={fill(t.coinHow4, { days: r.expireDays })} />
    </Group>

    <Group header={t.coinsHistory}>
      {d.history.length ? d.history.map((h) => <Row key={h.id}
        icon={<Tile icon={h.amount > 0 ? 'plus' : 'coin'} tone={h.amount > 0 ? 'coin' : 'gray'} />}
        title={(t as Record<string, string>)['ck_' + h.kind] ?? h.kind} sub={[date(h.created_at, lang), h.note].filter(Boolean).join(' · ')}
        value={<span className={h.amount > 0 ? 'plus' : ''}><CoinAmount n={h.amount} sign /></span>} />)
        : <div style={{ padding: 16 }}><Empty icon="coin" title={t.coinsEmpty} /></div>}
    </Group>
  </Screen>;
}

/* ---------- #/leaders ---------- */
type Board = { top: { place: number; name: string; score: number; me: boolean }[]; me: { place: number; score: number } | null };
export function LeadersScreen() {
  const { t, lang } = useApp();
  const data = useQuery<{ month: string; endsAt: string; prizes: number[]; referrals: Board; coins: Board }>('/coins/leaderboard', { poll: 30_000 });
  const [tab, setTab] = useState<'referrals' | 'coins'>('referrals');
  if (data.error && !data.data) return <Screen title={t.leadersTitle} back="coins"><ErrorState error={data.error} retry={data.reload} /></Screen>;
  if (!data.data) return <Screen title={t.leadersTitle} back="coins"><Skeleton height={120} /><Skeleton height={360} /></Screen>;
  const d = data.data, b = d[tab];
  const medal = (p: number) => (p === 1 ? '🥇' : p === 2 ? '🥈' : p === 3 ? '🥉' : String(p));
  const score = (n: number) => (tab === 'referrals' ? fill(t.friendsN, { n }) : <CoinAmount n={n} />);
  return <Screen title={t.leadersTitle} back="coins">
    <div className="coin-hero">
      <img className="art-sm" src="/brand/tanga/trophy.webp" alt="" />
      <div className="grow">
        <span className="t-headline">{fill(t.leadersEnds, { date: date(d.endsAt, lang) })}</span>
        {d.prizes.some((n) => n > 0) && <span className="t-sub">{fill(t.leadersPrizes, { a: num(d.prizes[0]), b: num(d.prizes[1]), c: num(d.prizes[2]) })}</span>}
      </div>
    </div>
    <Segmented<'referrals' | 'coins'> value={tab} onChange={setTab} options={[{ value: 'referrals', label: t.leadersInvites }, { value: 'coins', label: t.leadersCoins }]} />
    <Group footer={tab === 'referrals' ? t.leadersHint : undefined}>
      {b.top.length ? b.top.map((x) => <Row key={x.place + x.name} icon={<span className={'place' + (x.place <= 3 ? ' top' : '')}>{medal(x.place)}</span>}
        title={x.name + (x.me ? ` (${t.youMark})` : '')} value={score(x.score)} strong={x.me} />)
        : <div style={{ padding: 16 }}><Empty icon="trophy" title={t.leadersEmpty} /></div>}
    </Group>
    <Card tight>
      <div className="card-row"><span className="t-headline">{b.me ? fill(t.leadersYou, { place: b.me.place }) : t.leadersNoYou}</span>{b.me && <span className="num">{score(b.me.score)}</span>}</div>
    </Card>
  </Screen>;
}

/* ---------- #/giveaways ---------- */
export function GiveawaysScreen() {
  const { t, lang } = useApp();
  const list = useQuery<Giveaway[]>('/giveaways');
  const title = useTitle();
  if (list.error && !list.data) return <Screen title={t.giveawaysTitle} back="coins"><ErrorState error={list.error} retry={list.reload} /></Screen>;
  if (!list.data) return <Screen title={t.giveawaysTitle} back="coins"><Skeleton height={260} /><Skeleton height={260} /></Screen>;
  return <Screen title={t.giveawaysTitle} back="coins">
    {!list.data.length && <Empty icon="ticket" title={t.giveawaysEmpty} />}
    {list.data.map((g) => <a key={g.id} className="giveaway-card" href={'#/giveaway/' + g.id} onClick={() => haptic.tap()}>
      <img src={g.image || '/brand/tanga/banner-giveaway.webp'} alt="" loading="lazy" />
      <div className="giveaway-body">
        <div className="card-row">
          <span className="t-headline">{title(g)}</span>
          {g.status === 'active' ? <Status tone="success" label={fill(t.giveawayEnds, { date: date(g.ends_at, lang) })} /> : <Status tone="neutral" label={t.giveawayEnded} />}
        </div>
        <span className="t-sub"><Icon name="trophy" size={16} /> {(lang === 'tj' && g.prize_tj) || (lang === 'en' && g.prize_en) || g.prize}</span>
        <span className="t-foot">{fill(t.ticketsTotal, { n: num(g.tickets), p: num(g.participants) })}{g.mine ? ' · ' + fill(t.myTickets, { n: g.mine }) : ''}</span>
      </div>
    </a>)}
  </Screen>;
}

/* ---------- #/giveaway/:id ---------- */
export function GiveawayScreen({ id }: { id: number }) {
  const { t, lang, me, reloadMe, toast } = useApp();
  const data = useQuery<Giveaway>('/giveaways/' + id, { poll: 15_000 });
  const [count, setCount] = useState(1);
  const [key, setKey] = useState(newKey);
  const title = useTitle();
  if (data.error && !data.data) return <Screen back="giveaways" tabs={false}><ErrorState error={data.error} retry={data.reload} /></Screen>;
  if (!data.data) return <Screen back="giveaways" tabs={false}><Skeleton height={200} /><Skeleton height={240} /></Screen>;
  const g = data.data;
  const active = g.status === 'active' && new Date(g.ends_at).getTime() > Date.now();
  const bought = g.mine - (g.has_free ? 1 : 0);
  const left = Math.max(0, g.max_tickets - bought);
  const n = Math.min(count, left || 1);
  const prize = (lang === 'tj' && g.prize_tj) || (lang === 'en' && g.prize_en) || g.prize;

  async function join(c: number) {
    try {
      data.set(await api<Giveaway>(`/giveaways/${id}/join`, { body: { count: c, requestKey: key } }));
      setKey(newKey()); haptic.ok(); toast(t.joined); reloadMe(); invalidate('/giveaways', '/coins');
    } catch (error) { haptic.error(); toast(errorText(t, error), 'error'); setKey(newKey()); }
  }

  return <Screen back="giveaways" tabs={false}>
    <img className="giveaway-hero" src={g.image || '/brand/tanga/banner-giveaway.webp'} alt="" />
    <div>
      <h1 className="t-title">{title(g)}</h1>
      {g.sponsor && <span className="t-foot">{fill(t.sponsorBy, { name: g.sponsor })}</span>}
    </div>
    <Group>
      <Row icon={<Tile img="/brand/tanga/trophy.webp" tone="plain" />} title={t.prize} value={prize} />
      <Row icon={<Tile icon="clock" tone={active ? 'green' : 'gray'} />} title={active ? fill(t.giveawayEnds, { date: date(g.ends_at, lang) }) : g.status === 'drawn' ? t.giveawayEnded : t.drawSoon}
        value={`${g.winners_count} 🏆`} />
      <Row icon={<Tile img="/brand/tanga/golden-ticket.webp" tone="plain" />} title={fill(t.ticketsTotal, { n: num(g.tickets), p: num(g.participants) })}
        value={g.mine ? fill(t.myTickets, { n: g.mine }) : undefined} strong />
    </Group>

    {active && <Card>
      {g.free_ticket && !g.has_free
        ? <Button onClick={() => join(0)} icon={<Icon name="ticket" />}>{t.joinFree}</Button>
        : g.mine > 0 && <div className="joined-note"><Icon name="check" />{t.joined}</div>}
      {g.free_ticket && <span className="t-foot">{t.freeNote}</span>}
      {g.ticket_price > 0 && left > 0 && <>
        <div className="card-row">
          <span className="t-sub">{fill(t.ticketPrice, { price: num(g.ticket_price) })}<br /><span className="t-foot">{fill(t.ticketsLeft, { n: left })} · {fill(t.coinsAvailable, { n: num(me.coins) })}</span></span>
          <div className="stepper">
            <button type="button" aria-label="−" disabled={n <= 1} onClick={() => setCount(Math.max(1, n - 1))}>−</button>
            <b className="num">{n}</b>
            <button type="button" aria-label="+" disabled={n >= left} onClick={() => setCount(Math.min(left, n + 1))}>+</button>
          </div>
        </div>
        <Button variant="secondary" disabled={me.coins < n * g.ticket_price} onClick={() => join(n)} icon={<img className="btn-coin" src={COIN} alt="" />}>
          {fill(t.buyN, { n, price: num(n * g.ticket_price) + ' ' + t.tanga })}</Button>
        <span className="t-foot">{t.giveawayRules}</span>
      </>}
    </Card>}

    {g.status === 'drawn' && <Group header={t.winners}>
      {g.winners.map((w, i) => <Row key={i} icon={<Tile icon="trophy" tone="coin" />} title={w.name} value={`#${i + 1}`} />)}
    </Group>}

    <Group header={t.fairTitle} footer={t.fairText}>
      <div className="fair-box">
        <span className="t-caps">{t.seedHash}</span>
        <code>{g.seed_hash}</code>
        {g.seed && <><span className="t-caps">{t.seedOpen}</span><code>{g.seed}</code></>}
      </div>
    </Group>

    {!!g.entries?.length && <Group header={`${t.participants} · ${g.entries.length}`}>
      {g.entries.slice(0, 100).map((e, i) => <Row key={i} title={e.name + (e.me ? ` (${t.youMark})` : '')} value={<span className="num">🎟 {e.tickets}</span>} />)}
    </Group>}
  </Screen>;
}
