/** Рассылка всем покупателям бота: текст, аудитория, пробная отправка себе, прогресс. Админка — на русском. */
import { useState } from 'react';
import { api } from '../lib/api';
import { date } from '../lib/format';
import { useQuery } from '../lib/hooks';
import { Button, Card, Empty, ErrorState, Group, Notice, Row, Segmented, Sheet, Skeleton, Status, Switch, Tile, errorText, useApp } from '../ui';

type Item = { id: number; text: string; audience: string; status: 'sending' | 'done' | 'stopped'; total: number; sent: number; failed: number; created_at: string; finished_at: string | null };
type Data = { list: Item[]; sizes: Record<'all' | 'ru' | 'tj' | 'en', number> };
const audienceLabel: Record<string, string> = { all: 'Все', ru: 'Русский', tj: 'Тоҷикӣ', en: 'English' };

export function BroadcastAdmin() {
  const { t, lang, toast } = useApp();
  const data = useQuery<Data>('/admin/broadcasts', { poll: 4000 });
  const [text, setText] = useState('');
  const [audience, setAudience] = useState<'all' | 'ru' | 'tj' | 'en'>('all');
  const [withButton, setWithButton] = useState(true);
  const [confirm, setConfirm] = useState(false);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  const d = data.data;
  const running = d.list.find((b) => b.status === 'sending');
  const body = { text, audience, withButton };

  async function test() {
    try { await api('/admin/broadcasts/test', { body }); toast('Отправлено вам в бот — проверьте'); } catch (error) { toast(errorText(t, error), 'error'); }
  }
  async function send() {
    try { await api('/admin/broadcasts', { body }); setConfirm(false); setText(''); toast('Рассылка запущена'); await data.reload(); }
    catch (error) { toast((error as { code?: string }).code === 'broadcast_running' ? 'Уже идёт другая рассылка' : errorText(t, error), 'error'); }
  }
  async function stop(id: number) {
    try { await api(`/admin/broadcasts/${id}/stop`, { body: {} }); await data.reload(); } catch (error) { toast(errorText(t, error), 'error'); }
  }

  return <>
    {running && <Card>
      <div className="card-row" style={{ justifyContent: 'flex-start' }}>
        <Tile icon="send" tone="blue" size="lg" />
        <div style={{ flex: 1 }}><div className="t-headline">Идёт рассылка №{running.id}</div>
          <div className="t-sub">{running.sent + running.failed} из {running.total} · доставлено {running.sent}</div></div>
      </div>
      <div className="progress"><b style={{ width: `${running.total ? Math.min(100, (running.sent + running.failed) / running.total * 100) : 100}%` }} /></div>
      <Button variant="danger" onClick={() => stop(running.id)}>Остановить</Button>
    </Card>}

    <Card>
      <span className="t-headline">Новая рассылка</span>
      <label className="field"><span className="t-caps">Текст ({text.length}/3500)</span>
        <textarea className="review-input" rows={6} maxLength={3500} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={'🎉 Дӯконча открылась!\n\n**Скидка 10%** на Telegram Stars до воскресенья.'} /></label>
      <span className="t-foot">**жирный**, __курсив__. Ссылки вставляйте как есть.</span>
      <span className="t-caps">Кому</span>
      <Segmented value={audience} onChange={(v) => setAudience(v as typeof audience)} options={(['all', 'tj', 'ru', 'en'] as const).map((a) => ({ value: a, label: `${audienceLabel[a]} · ${d.sizes[a]}` }))} />
      <Row title="Кнопка «Открыть магазин»" sub="На языке каждого получателя" trailing={<Switch label="Кнопка" checked={withButton} onChange={setWithButton} />} />
      <div className="btn-row">
        <Button variant="secondary" disabled={!text.trim()} onClick={test}>Пробная себе</Button>
        <Button disabled={!text.trim() || !!running || !d.sizes[audience]} onClick={() => setConfirm(true)}>Отправить {d.sizes[audience]}</Button>
      </div>
    </Card>
    <Notice icon="info">Сначала отправьте пробную себе. Рассылка идёт около 20 сообщений в секунду; кто остановил бота — пропускается. Не чаще 1–2 раз в неделю, иначе люди блокируют бота.</Notice>

    <Group header="История">
      {d.list.length ? d.list.map((b) => <Row key={b.id} icon={<Tile icon="send" tone={b.status === 'done' ? 'green' : b.status === 'sending' ? 'blue' : 'gray'} />}
        title={b.text.split('\n')[0].slice(0, 60) || '—'}
        sub={`${date(b.created_at, lang)} · ${audienceLabel[b.audience]} · доставлено ${b.sent} из ${b.total}${b.failed ? `, ошибок ${b.failed}` : ''}`}
        trailing={<Status label={b.status === 'done' ? 'Готово' : b.status === 'sending' ? 'Идёт' : 'Стоп'} tone={b.status === 'done' ? 'success' : b.status === 'sending' ? 'warning' : 'neutral'} />} />)
        : <Empty icon="send" title="Рассылок ещё не было" />}
    </Group>

    {confirm && <Sheet title="Отправить рассылку?" onClose={() => setConfirm(false)}>
      <span className="t-body">Получат <b>{d.sizes[audience]}</b> человек ({audienceLabel[audience]}). Отменить уже отправленные сообщения нельзя.</span>
      <Button onClick={send}>Да, отправить</Button>
      <Button variant="plain" onClick={() => setConfirm(false)}>Отмена</Button>
    </Sheet>}
  </>;
}
