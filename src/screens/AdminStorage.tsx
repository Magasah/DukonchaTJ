/** Админка → «Хранение данных»: сколько места занято, сроки очистки чеков/фото/чатов, очистка по кнопке. */
import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useQuery } from '../lib/hooks';
import { Button, Card, ErrorState, Field, Group, Notice, Row, Skeleton, Tile, errorText, useApp } from '../ui';

type Retention = { receiptDays: number; photoDays: number; chatDays: number };
type Stats = { bytes: number; tables: { name: string; bytes: number }[]; stored: { receipts: number; photos: number } };
const LIMITS: Record<keyof Retention, [number, number]> = { receiptDays: [3, 365], photoDays: [3, 365], chatDays: [14, 3650] };
const NAMES: Record<string, string> = { topups: 'Пополнения и чеки', support_messages: 'Сообщения поддержки', orders: 'Заказы', media: 'Картинки баннеров', ledger: 'Движения денег', users: 'Пользователи', products: 'Товары', bot_files: 'Файлы бота', coin_ledger: 'Танга' };
const size = (b: number) => b >= 1 << 30 ? (b / (1 << 30)).toFixed(2) + ' ГБ' : b >= 1 << 20 ? (b / (1 << 20)).toFixed(1) + ' МБ' : Math.ceil(b / 1024) + ' КБ';

export function StorageAdmin() {
  const { t, toast } = useApp();
  const data = useQuery<{ retention: Retention; stats: Stats }>('/admin/storage');
  const [form, setForm] = useState<Record<keyof Retention, string> | null>(null);
  const [errors, setErrors] = useState<Partial<Record<keyof Retention, string>>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data.data && !form) setForm({ receiptDays: String(data.data.retention.receiptDays), photoDays: String(data.data.retention.photoDays), chatDays: String(data.data.retention.chatDays) });
  }, [data.data, form]);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data || !form) return <Skeleton height={300} />;
  const { stats } = data.data;
  const set = (k: keyof Retention) => (v: string) => { setForm({ ...form, [k]: v.replace(/\D/g, '') }); setErrors({ ...errors, [k]: undefined }); };

  async function save() {
    const body: Record<string, number> = {}, bad: typeof errors = {};
    for (const k of Object.keys(LIMITS) as (keyof Retention)[]) {
      const v = Number(form![k]), [min, max] = LIMITS[k];
      if (!Number.isInteger(v) || v < min || v > max) bad[k] = `От ${min} до ${max} дней`; else body[k] = v;
    }
    setErrors(bad);
    if (Object.keys(bad).length) return;
    try { await api('/admin/retention', { method: 'PUT', body }); toast('Сохранено'); data.reload(); }
    catch (error) { toast(error instanceof ApiError && error.code === 'retention' ? 'Проверьте сроки' : errorText(t, error), 'error'); }
  }
  async function purge() {
    setBusy(true);
    try {
      const r = await api<{ purged: { receipts: number; photos: number; chats: number } }>('/admin/storage/purge', { body: {} });
      toast(`Удалено: чеков ${r.purged.receipts}, фото ${r.purged.photos}, чатов ${r.purged.chats}`);
      data.reload();
    } catch (error) { toast(errorText(t, error), 'error'); } finally { setBusy(false); }
  }

  return <>
    <Card>
      <span className="t-foot">База данных занимает</span>
      <span className="t-money num">{size(stats.bytes)}</span>
      <span className="t-foot">Хранится картинок: чеков {stats.stored.receipts}, фото в чатах {stats.stored.photos}</span>
    </Card>
    <Group header="Что занимает место">
      {stats.tables.map((x) => <Row key={x.name} icon={<Tile icon="chart" tone="gray" />} title={NAMES[x.name] ?? x.name} value={size(x.bytes)} />)}
    </Group>
    <Card>
      <span className="t-headline">Сроки хранения</span>
      <span className="t-foot">Раз в час сервер сам удаляет старые картинки. Сами пополнения, заказы, суммы и деньги не удаляются никогда. Отпечаток чека остаётся — повторный чек всё равно будет пойман.</span>
      <Field label="Картинки чеков — дней после проверки" inputMode="numeric" value={form.receiptDays} onChange={set('receiptDays')} error={errors.receiptDays} hint="От 3 до 365. Чеки на проверке не удаляются" />
      <Field label="Фото в чате поддержки — дней" inputMode="numeric" value={form.photoDays} onChange={set('photoDays')} error={errors.photoDays} hint="От 3 до 365. Сообщение остаётся с пометкой «фото удалено»" />
      <Field label="Закрытые чаты целиком — дней" inputMode="numeric" value={form.chatDays} onChange={set('chatDays')} error={errors.chatDays} hint="От 14 до 3650" />
      <Button onClick={save}>Сохранить</Button>
    </Card>
    <Notice icon="info">Удалённую картинку вернуть нельзя. Если по пополнению спор — разберитесь до истечения срока.</Notice>
    <Button variant="secondary" busy={busy} onClick={purge}>Очистить старое сейчас</Button>
  </>;
}
