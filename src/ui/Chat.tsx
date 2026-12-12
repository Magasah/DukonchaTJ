/** Сообщения чата в стиле Telegram: время внутри пузыря, галочки прочтения, разделители по дням. */
import { useEffect, useState, type ReactNode } from 'react';
import { imageUrl } from '../lib/api';
import { useApp } from './index';
import { Lightbox } from './Lightbox';

export type ChatMessage = { id: number | string; author: 'user' | 'admin' | 'bot' | 'system'; text: string; created_at?: string; source?: 'app' | 'telegram'; has_photo?: boolean; image?: boolean };

const time = (iso?: string) => iso ? new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
function day(iso: string, lang: 'ru' | 'tj' | 'en') {
  const d = new Date(iso), now = new Date();
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (same(d, now)) return lang === 'tj' ? 'Имрӯз' : lang === 'en' ? 'Today' : 'Сегодня';
  if (same(d, yesterday)) return lang === 'tj' ? 'Дирӯз' : lang === 'en' ? 'Yesterday' : 'Вчера';
  return d.toLocaleDateString(lang === 'tj' ? 'tg-TJ' : lang === 'en' ? 'en-GB' : 'ru-RU', { day: 'numeric', month: 'long' });
}

/**
 * mine — чьи сообщения справа ('user' для покупателя, 'admin' для админа).
 * unreadByOther — сколько последних моих сообщений ещё не прочитано (одна галочка), остальные — две.
 */
export function ChatMessages({ messages, mine, unreadByOther = 0, labels }: { messages: ChatMessage[]; mine: 'user' | 'admin'; unreadByOther?: number; labels: { other: string; telegram: string } }) {
  const { lang } = useApp();
  const myIds = messages.filter((m) => m.author === mine).map((m) => m.id);
  const unread = new Set(unreadByOther > 0 ? myIds.slice(-unreadByOther) : []);
  const out: ReactNode[] = [];
  let lastDay = '';
  for (const m of messages) {
    if (m.created_at) {
      const d = day(m.created_at, lang);
      if (d !== lastDay) { out.push(<div key={'d' + m.id} className="chat-day"><span>{d}</span></div>); lastDay = d; }
    }
    if (m.author === 'system') { out.push(<div key={m.id} className="chat-system t-foot">{m.text}</div>); continue; }
    const own = m.author === mine;
    out.push(<div key={m.id} className={'bubble ' + (own ? 'out' : m.author === 'admin' ? 'admin' : 'in')}>
      {!own && <small>{labels.other}</small>}
      {m.image ? <ChatPhoto id={m.id} /> : m.has_photo && <span className="bubble-photo">📷</span>}{m.image && m.text === '📷' ? null : m.text}
      <span className="meta">{m.source === 'telegram' && <span title={labels.telegram}>TG · </span>}{time(m.created_at)}{own && <span className="ticks">{unread.has(m.id) ? '✓' : '✓✓'}</span>}</span>
    </div>);
  }
  return <>{out}</>;
}

/** Фото из чата: грузится с авторизацией (чужие фото сервер не отдаёт), по нажатию — на весь экран с приближением. */
function ChatPhoto({ id }: { id: number | string }) {
  const { t } = useApp();
  const [src, setSrc] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let url = '', live = true;
    imageUrl('/support/photo/' + id).then((u) => { url = u; if (live) setSrc(u); else URL.revokeObjectURL(u); }).catch(() => {});
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return <>
    {src ? <img className="bubble-image" src={src} alt="" onClick={() => setOpen(true)} /> : <span className="bubble-image loading skeleton" />}
    {open && src && <Lightbox images={[src]} onClose={() => setOpen(false)} closeLabel={t.close} />}
  </>;
}
