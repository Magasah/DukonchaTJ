/** Админка → «Автовыдача Fragment»: кошелёк TON, режимы Stars/Premium, лимиты, последние выдачи. */
import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useQuery } from '../lib/hooks';
import { tjs } from '../lib/format';
import { Button, Card, CopyButton, Empty, ErrorState, Field, Group, Notice, Row, Segmented, Skeleton, Status, Tile, errorText, useApp } from '../ui';

type Mode = 'off' | 'semi' | 'auto';
type Settings = { stars: Mode; premium: Mode; maxOrderMilli: number; maxDayMilli: number; reserveMilli: number; minMargin: number };
type Job = { order_id: number; kind: 'stars' | 'premium'; status: string; recipient_name: string; ton_nano: string | null; cost_dirams: number | null; profit_dirams: number | null;
  tx_hash: string | null; error: string; units: number; recipient: string; price: number };
type Info = { enabled: boolean; address?: string; version?: string; balance?: string | null; spentToday?: string; settings: Settings; jobs: Job[]; error?: string };

const ton = (nano: string | null | undefined) => nano == null ? '—' : (Number(BigInt(nano) / 1_000_000n) / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 }) + ' TON';
const MODES: { value: Mode; label: string }[] = [{ value: 'off', label: 'Выключено' }, { value: 'semi', label: 'По кнопке' }, { value: 'auto', label: 'Сам' }];
const STATUS: Record<string, [string, 'success' | 'warning' | 'danger' | 'neutral']> = {
  quoting: ['Цена…', 'neutral'], quoted: ['Ждёт оплаты', 'warning'], paying: ['Платим', 'warning'], sent: ['В сети', 'warning'],
  confirmed: ['Оплачено', 'success'], failed: ['Не прошло', 'danger'], manual: ['Вручную', 'neutral'], unknown: ['Проверить!', 'danger'],
};
const FIELDS = [['maxOrderMilli', 'Лимит на заказ, TON'], ['maxDayMilli', 'Лимит в сутки, TON'], ['reserveMilli', 'Не трогать остаток, TON']] as const;

export function AutoAdmin() {
  const { t, toast } = useApp();
  const data = useQuery<Info>('/admin/auto', { poll: 10000 });
  const [form, setForm] = useState<Record<string, string> | null>(null);
  const [modes, setModes] = useState<Pick<Settings, 'stars' | 'premium'> | null>(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    if (!data.data || form) return;
    const s = data.data.settings;
    setForm({ maxOrderMilli: String(s.maxOrderMilli / 1000), maxDayMilli: String(s.maxDayMilli / 1000), reserveMilli: String(s.reserveMilli / 1000), minMargin: String(s.minMargin / 100) });
    setModes({ stars: s.stars, premium: s.premium });
  }, [data.data, form]);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data || !form || !modes) return <Skeleton height={300} />;
  const info = data.data;

  async function save(next = modes!) {
    const milli = (v: string) => Math.round(Number(v.replace(',', '.')) * 1000);
    const body = { ...next, maxOrderMilli: milli(form!.maxOrderMilli), maxDayMilli: milli(form!.maxDayMilli), reserveMilli: milli(form!.reserveMilli),
      minMargin: Math.round(Number(form!.minMargin.replace(',', '.')) * 100) };
    try { await api('/admin/auto/settings', { method: 'PUT', body }); toast('Сохранено'); data.reload(); }
    catch (error) { toast(error instanceof ApiError && error.code === 'settings' ? 'Проверьте лимиты: на заказ не больше, чем в сутки' : errorText(t, error), 'error'); }
  }
  async function act(id: number, action: 'pay' | 'manual' | 'retry' | 'check') {
    setBusy(`${id}:${action}`);
    try {
      const r = await api<{ status?: string; error?: string }>(`/admin/auto/${id}/${action}`, { body: {} });
      toast(r.error ? r.error : action === 'pay' ? 'Перевод отправлен' : 'Готово', r.error ? 'error' : undefined);
      data.reload();
    } catch (error) {
      const code = error instanceof ApiError ? error.code : '';
      toast(code === 'wallet_busy' ? 'Предыдущий перевод ещё подтверждается' : code === 'job_state' ? 'Уже обработано' : errorText(t, error), 'error');
    } finally { setBusy(''); }
  }
  async function checkLogin() {
    setBusy('login');
    try {
      const r = await api<{ ok: boolean; error?: string; telegram?: boolean; wallet?: boolean; relogged?: boolean }>('/admin/auto/check', { body: {} });
      toast(r.ok ? `Вход работает · кошелёк ${r.wallet ? '✓' : '✗'} · Telegram ${r.telegram ? '✓' : '✗'}${r.relogged ? ' · бот вошёл заново сам' : ''}` : r.error ?? 'Ошибка', r.ok ? undefined : 'error');
    }
    catch (error) { toast(errorText(t, error), 'error'); } finally { setBusy(''); }
  }

  return <>
    {!info.enabled
      ? <Notice icon="alert" tone="warning">Автовыдача выключена: в Railway → Variables нет ключей FRAGMENT_SEED, FRAGMENT_COOKIES и TONAPI_KEY. Заказы Stars и Premium выдаются вручную, как раньше.</Notice>
      : <Card>
          <span className="t-foot">Кошелёк для Fragment ({info.version})</span>
          <span className="t-money num">{info.balance != null ? ton(info.balance) : '—'}</span>
          <div className="card-row"><span className="secret-box" style={{ flex: 1 }}>{info.address}</span><CopyButton text={info.address ?? ''} /></div>
          <span className="t-foot">Сверьте адрес с Tonkeeper. За сутки потрачено: {ton(info.spentToday)}</span>
          {info.error && <span className="t-foot" style={{ color: 'var(--danger)' }}>{info.error}</span>}
          <Button variant="secondary" busy={busy === 'login'} onClick={checkLogin}>Проверить вход в Fragment</Button>
        </Card>}

    <Card>
      <span className="t-headline">Режим</span>
      <span className="t-sub">⭐ Stars</span>
      <Segmented value={modes.stars} options={MODES} onChange={(v) => { const n = { ...modes, stars: v }; setModes(n); void save(n); }} />
      <span className="t-sub">💎 Premium</span>
      <Segmented value={modes.premium} options={MODES} onChange={(v) => { const n = { ...modes, premium: v }; setModes(n); void save(n); }} />
      <span className="t-foot">«По кнопке» — бот узнаёт цену и присылает «⚡ Оплатить» в карточке заказа. «Сам» — платит сразу. Невыгодные заказы всегда уходят вручную.</span>
    </Card>

    <Card>
      <span className="t-headline">Лимиты</span>
      {FIELDS.map(([k, label]) => <Field key={k} label={label} inputMode="decimal" value={form[k]} onChange={(v) => setForm({ ...form, [k]: v.replace(/[^\d.,]/g, '') })} />)}
      <Field label="Минимальная прибыль с заказа, TJS" inputMode="decimal" value={form.minMargin} onChange={(v) => setForm({ ...form, minMargin: v.replace(/[^\d.,]/g, '') })} hint="Если Fragment дороже — заказ уходит вам вручную" />
      <Button onClick={() => save()}>Сохранить</Button>
    </Card>

    <Group header="Последние выдачи">
      {info.jobs.length === 0 && <Empty icon="sparkles" title="Пока не было" />}
      {info.jobs.map((j) => {
        const [label, tone] = STATUS[j.status] ?? [j.status, 'neutral'];
        return <div key={j.order_id}>
          <Row icon={<Tile icon={j.kind === 'stars' ? 'star' : 'diamond'} tone={j.kind === 'stars' ? 'star' : 'indigo'} />}
            title={`№${j.order_id} · ${j.kind === 'stars' ? j.units + ' ⭐' : j.units + ' мес.'} → @${j.recipient}`}
            sub={`${ton(j.ton_nano)}${j.cost_dirams != null ? ` ≈ ${tjs(j.cost_dirams)} · прибыль ${tjs(j.profit_dirams ?? 0)}` : ''}`}
            href={j.tx_hash ? `https://tonviewer.com/transaction/${j.tx_hash}` : undefined}
            trailing={<Status label={label} tone={tone} />} />
          {j.error && <div className="row-warning t-foot">{j.error}</div>}
          {(j.status === 'quoted' || j.status === 'failed') && <div className="card-row" style={{ padding: '0 16px 12px' }}>
            <Button busy={busy === `${j.order_id}:pay`} onClick={() => act(j.order_id, 'pay')}>Оплатить</Button>
            <Button variant="secondary" busy={busy === `${j.order_id}:manual`} onClick={() => act(j.order_id, 'manual')}>Вручную</Button>
          </div>}
          {(j.status === 'sent' || j.status === 'unknown') && <div className="card-row" style={{ padding: '0 16px 12px' }}>
            <Button variant="secondary" busy={busy === `${j.order_id}:check`} onClick={() => act(j.order_id, 'check')}>Проверить перевод</Button>
          </div>}
          {j.status === 'manual' && <div className="card-row" style={{ padding: '0 16px 12px' }}>
            <Button variant="plain" busy={busy === `${j.order_id}:retry`} onClick={() => act(j.order_id, 'retry')}>Попробовать Fragment ещё раз</Button>
          </div>}
        </div>;
      })}
    </Group>
    <Notice icon="shield">Seed-фраза и cookies хранятся только в переменных Railway и никогда не показываются здесь. Держите на этом кошельке только оборотные TON.</Notice>
  </>;
}
