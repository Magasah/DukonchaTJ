/** Сообщения чата в стиле Telegram: время внутри пузыря, галочки прочтения, разделители по дням. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { haptic } from '../lib/telegram';
import { imageUrl } from '../lib/api';
import { useApp } from './index';
import { Lightbox } from './Lightbox';
import { Icon } from './Icon';

export type ChatMessage = { id: number | string; author: 'user' | 'admin' | 'bot' | 'system'; text: string; created_at?: string; source?: 'app' | 'telegram'; has_photo?: boolean; image?: boolean; photo_gone?: boolean };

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
  const { lang, t } = useApp();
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
    const text = m.text === '📷' && (m.image || m.photo_gone) ? '' : m.text;
    out.push(<Bubble key={m.id} className={own ? 'out' : m.author === 'admin' ? 'admin' : 'in'} copyText={text}>
      {!own && <small>{labels.other}</small>}
      {m.image ? <ChatPhoto id={m.id} /> : m.photo_gone ? <span className="photo-gone">📷 {t.photoGone}</span> : m.has_photo && <span className="bubble-photo">📷</span>}{text}
      <span className="meta">{m.source === 'telegram' && <span title={labels.telegram}>TG · </span>}{time(m.created_at)}{own && <span className="ticks">{unread.has(m.id) ? '✓' : '✓✓'}</span>}</span>
    </Bubble>);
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

/**
 * Пузырь сообщения. Долгое нажатие (или правая кнопка мыши) — меню как в iOS: пузырь «приподнимается» над размытым фоном,
 * под ним «Копировать». Пока палец двигается (прокрутка) — меню не открывается. На компьютере текст ещё и выделяется мышью.
 */
export function Bubble({ className, copyText, children }: { className: string; copyText: string; children: ReactNode }) {
  const { t, toast } = useApp();
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const start = useRef({ x: 0, y: 0 });
  const [pressed, setPressed] = useState(false);
  const [menu, setMenu] = useState<DOMRect | null>(null);
  const open = () => { if (!ref.current || !copyText.trim()) return; haptic.tap(); setMenu(ref.current.getBoundingClientRect()); setPressed(false); };
  const cancel = () => { clearTimeout(timer.current); setPressed(false); };
  async function copy() {
    try { await navigator.clipboard.writeText(copyText); }
    catch {   // старые WebView без Clipboard API
      const area = document.createElement('textarea'); area.value = copyText; area.style.position = 'fixed'; area.style.opacity = '0';
      document.body.appendChild(area); area.select(); document.execCommand('copy'); area.remove();
    }
    haptic.ok(); toast(t.copied); setMenu(null);
  }
  const below = menu ? menu.bottom + 120 < window.innerHeight : true;
  return <>
    <div ref={ref} className={'bubble ' + className + (pressed ? ' pressed' : '')} style={menu ? { visibility: 'hidden' } : undefined}
      onContextMenu={(e) => { e.preventDefault(); open(); }}
      onTouchStart={(e) => { start.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; setPressed(true); timer.current = window.setTimeout(open, 420); }}
      onTouchMove={(e) => { if (Math.hypot(e.touches[0].clientX - start.current.x, e.touches[0].clientY - start.current.y) > 8) cancel(); }}
      onTouchEnd={cancel} onTouchCancel={cancel}>
      {children}
    </div>
    {menu && createPortal(<>
      <div className="msg-menu-backdrop" onClick={() => setMenu(null)} />
      <div className="msg-menu" role="menu" style={{
        top: below ? menu.top : Math.max(16, menu.top - 120), left: className === 'out' ? undefined : Math.max(16, menu.left),
        right: className === 'out' ? Math.max(16, window.innerWidth - menu.right) : undefined, alignItems: className === 'out' ? 'flex-end' : 'flex-start',
        flexDirection: below ? 'column' : 'column-reverse' }}>
        <div className={'bubble ' + className} style={{ width: menu.width }}>{children}</div>
        <div className="msg-menu-list">
          <button type="button" role="menuitem" onClick={() => void copy()}>{t.copy}<Icon name="copy" size={20} /></button>
        </div>
      </div>
    </>, document.body)}
  </>;
}
