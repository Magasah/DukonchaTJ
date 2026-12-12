import { useEffect, useRef, useState } from 'react';
import { api, newKey } from '../lib/api';
import { answer, answerQuick, quickQuestions, type Reply } from '../lib/assistant';
import { useQuery, useStored } from '../lib/hooks';
import { haptic, openLink } from '../lib/telegram';
import { prepareImage } from '../lib/image';
import { ChatMessages, type ChatMessage } from '../ui/Chat';
import { Button, Icon, Screen, errorText, useApp } from '../ui';

type Ticket = { id: number; status: 'open' | 'closed'; unread_admin: number; messages: ChatMessage[] } | null;
type Local = { from: 'me' | 'bot'; text: string; links?: Reply['links']; unknown?: boolean };

/** Поддержка: сначала мгновенный офлайн-помощник, при необходимости — живой оператор в том же окне. */
export function Support() {
  const { t, lang, me, reloadMe, toast } = useApp();
  const [local, setLocal] = useStored<Local[]>('assistant-chat', []);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const ticket = useQuery<Ticket>('/support', { poll: 6000 });
  const wallet = useQuery<{ methods: { name: string; status: string; fee_bps: number; min_amount: number }[] }>('/wallet');
  const end = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const open = ticket.data?.status === 'open';
  const context = { lang, balance: me.balance, openTopup: me.openTopup, methods: wallet.data?.methods };

  useEffect(() => { reloadMe(); }, [ticket.data?.messages.length]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [local.length, ticket.data?.messages.length]);

  async function toOperator(question: string) {
    setSending(true);
    try {
      const transcript = local.slice(-6).map((m) => `${m.from === 'me' ? '👤' : '🤖'} ${m.text}`);
      const result = await api<Ticket>('/support/messages', { body: { text: question, requestKey: newKey(), transcript } });
      ticket.set(result);
      setLocal([]);
      haptic.ok();
    } catch (error) { toast(errorText(t, error), 'error'); } finally { setSending(false); }
  }

  function ask(question: string, reply: Reply) {
    setLocal((prev) => [...prev, { from: 'me', text: question },
      reply.unknown && !reply.text ? { from: 'bot', text: t.supportNotFound, unknown: true } : { from: 'bot', text: reply.text, links: reply.links, unknown: reply.unknown }]);
    haptic.tap();
  }

  async function send() {
    const q = text.trim();
    if (!q) return;
    setText('');
    if (open) return toOperator(q);
    ask(q, answer(q, context));
  }

  /** Фото оператору: только картинки — телефон пересжимает в JPEG, сервер ещё раз проверяет и чистит. Сразу открывает чат с оператором. */
  async function sendPhoto(file: File | undefined) {
    if (!file) return;
    setSending(true);
    try {
      const prepared = await prepareImage(file);
      // первое обращение — сначала открываем чат с контекстом из помощника
      if (!open && local.length) await api<Ticket>('/support/messages', { body: { text: lastQuestion || t.callOperator, requestKey: newKey(), transcript: local.slice(-6).map((m) => `${m.from === 'me' ? '👤' : '🤖'} ${m.text}`) } });
      ticket.set(await api<Ticket>('/support/photo?key=' + newKey(), { raw: prepared }));
      setLocal([]);
      haptic.ok();
    } catch (error) { haptic.error(); toast(errorText(t, error), 'error'); } finally { setSending(false); if (picker.current) picker.current.value = ''; }
  }

  async function closeChat() {
    try { ticket.set(await api<Ticket>('/support/close', { body: { ticketId: ticket.data!.id } })); } catch (error) { toast(errorText(t, error), 'error'); }
  }

  const lastUnknown = !open && local.at(-1)?.unknown;
  const lastQuestion = [...local].reverse().find((m) => m.from === 'me')?.text ?? '';
  const greeting = me.app.supportGreeting || t.supportHello;
  return <Screen back="" tabs={false} className="chat-screen">
    <div className="chat-head">
      <div className="avatar"><Icon name="support" /></div>
      <div className="grow"><div className="t-headline">{t.supportTitle} Дӯконча</div><div className="t-foot online">{t.replyTime}</div></div>
    </div>
    {me.botUsername && <Button variant="secondary" icon={<img src="/catalog/icons/telegram.webp" alt="" />} onClick={() => openLink('https://t.me/' + me.botUsername)}>{t.openInTelegram}</Button>}
    <div className="chat">
      <div className="bubble in"><small>{t.assistant}</small>{greeting}</div>

      {ticket.data && <ChatMessages messages={ticket.data.messages} mine="user" unreadByOther={open ? ticket.data.unread_admin : 0} labels={{ other: t.operator, telegram: 'Telegram' }} />}
      {ticket.data?.status === 'closed' && !local.length && <div className="chat-system t-foot">{t.chatClosed}</div>}
      {open && ticket.data!.messages.at(-1)?.author === 'user' && <div className="chat-system t-foot">{t.operatorWait}</div>}

      {local.map((m, i) => <div key={i} className={'bubble ' + (m.from === 'me' ? 'out' : 'in')}>
        {m.from === 'bot' && <small>{t.assistant}</small>}{m.text}
        {m.links && <div className="quick" style={{ marginTop: 8 }}>{m.links.map((l) => <a key={l.href} className="chip" href={l.href} style={{ display: 'inline-flex', alignItems: 'center' }}>{l.label}</a>)}</div>}
      </div>)}

      {lastUnknown && <Button onClick={() => toOperator(lastQuestion)} busy={sending} icon={<Icon name="support" />}>{t.callOperator}</Button>}
      {!open && <div className="quick">
        {quickQuestions.map((k) => <button key={k} type="button" className="chip" onClick={() => ask(t[k], answerQuick(k, context))}>{t[k]}</button>)}
        {!lastUnknown && local.length > 0 && <button type="button" className="chip" onClick={() => toOperator(lastQuestion || t.callOperator)}>{t.callOperator}</button>}
      </div>}
      {open && <Button variant="danger" small onClick={closeChat}>{t.endChat}</Button>}
      <div ref={end} />
    </div>
    <div className="composer">
      {/* только фото: accept без файлов и документов; HEIC iPhone сам отдаёт как JPEG */}
      <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => void sendPhoto(e.target.files?.[0])} />
      <button type="button" className="attach-btn" aria-label={t.attachPhoto} title={t.attachPhoto} disabled={sending} onClick={() => picker.current?.click()}><Icon name="image" /></button>
      <textarea rows={1} value={text} placeholder={t.supportPlaceholder} maxLength={2000}
        onChange={(e) => { setText(e.target.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px'; }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
      <button type="button" className="send-btn" aria-label="Send" disabled={!text.trim() || sending} onClick={() => void send()}><Icon name="send" /></button>
    </div>
  </Screen>;
}
