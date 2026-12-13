/**
 * «Связаться с покупателем» для админки: открыть личку в Telegram (если есть @username)
 * и написать через бота — работает всегда, даже без username; сообщение попадает и в чат поддержки покупателя.
 */
import { useState } from 'react';
import { api } from '../lib/api';
import { useQuery } from '../lib/hooks';
import { openLink } from '../lib/telegram';
import { Button, Card, Group, Row, Sheet, Tile, errorText, useApp } from '../ui';

type QuickReply = { title: string; ru: string; tj: string; en: string };

export function ContactUser({ userId, username, name, lang = 'ru', orderId }: { userId: string; username?: string | null; name?: string; lang?: string; orderId?: number }) {
  const [open, setOpen] = useState(false);
  return <>
    <Group header="Связаться с покупателем" footer={username ? undefined : 'У покупателя нет @username — напишите через бота: сообщение придёт ему в Telegram от бота Дӯконча.'}>
      {username && <Row onClick={() => openLink('https://t.me/' + username)} icon={<Tile icon="chat" tone="blue" />} title="Написать в Telegram" sub={'@' + username + ' · личный чат'} />}
      <Row onClick={() => setOpen(true)} icon={<Tile icon="send" tone="indigo" />} title="Написать через бота" sub={orderId ? `Сообщение по заказу №${orderId}` : 'Придёт в бот и в чат поддержки'} />
    </Group>
    {open && <MessageSheet userId={userId} name={name} lang={lang} orderId={orderId} onClose={() => setOpen(false)} />}
  </>;
}

function MessageSheet({ userId, name, lang, orderId, onClose }: { userId: string; name?: string; lang: string; orderId?: number; onClose(): void }) {
  const { t, toast } = useApp();
  const replies = useQuery<QuickReply[]>('/admin/quick-replies');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const fill = (q: QuickReply) => ((lang === 'tj' && q.tj) || (lang === 'en' && q.en) || q.ru).replace(/\{name\}/g, name ?? '');
  async function send() {
    setBusy(true);
    try {
      const r = await api<{ ticketId: number }>(`/admin/users/${userId}/message`, { body: { text, ...(orderId ? { orderId } : {}) } });
      toast('Отправлено — ответ придёт в чат поддержки');
      onClose();
      location.hash = '#/admin/chat/' + r.ticketId;
    } catch (error) { toast(errorText(t, error), 'error'); } finally { setBusy(false); }
  }
  return <Sheet title={orderId ? `Сообщение по заказу №${orderId}` : 'Сообщение покупателю'} onClose={onClose}>
    <div className="quick">{(replies.data ?? []).map((q, i) => <button key={i} type="button" className="chip" onClick={() => setText(fill(q))}>{q.title}</button>)}</div>
    <Card tight>
      <textarea className="textarea" rows={4} maxLength={2000} autoFocus value={text} placeholder="Например: пришлите, пожалуйста, правильный логин TikTok" onChange={(e) => setText(e.target.value)} />
      <span className="t-foot">Покупатель получит сообщение от бота{orderId ? ` с номером заказа №${orderId}` : ''} и сможет ответить в чате поддержки. Язык шаблонов — язык покупателя ({lang}).</span>
    </Card>
    <Button busy={busy} disabled={!text.trim()} onClick={send}>Отправить</Button>
  </Sheet>;
}
