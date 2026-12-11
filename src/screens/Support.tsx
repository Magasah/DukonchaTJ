import { useEffect, useRef, useState } from 'react';
import { api, newKey } from '../lib/api';
import { answer, answerQuick, quickQuestions, type Reply } from '../lib/assistant';
import { useQuery, useStored } from '../lib/hooks';
import { haptic } from '../lib/telegram';
import { Button, Icon, Screen, errorText, useApp } from '../ui';

type ServerMessage = { id: number; author: 'user' | 'admin' | 'bot' | 'system'; text: string; created_at: string };
type Ticket = { id: number; status: 'open' | 'closed'; messages: ServerMessage[] } | null;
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

  async function closeChat() {
    try { ticket.set(await api<Ticket>('/support/close', { body: { ticketId: ticket.data!.id } })); } catch (error) { toast(errorText(t, error), 'error'); }
  }

  const lastUnknown = !open && local.at(-1)?.unknown;
  const lastQuestion = [...local].reverse().find((m) => m.from === 'me')?.text ?? '';
  const greeting = me.app.supportGreeting || t.supportHello;
  return <Screen title={t.supportTitle} back="" tabs={false}
    action={open ? <Button small variant="secondary" onClick={closeChat}>{t.endChat}</Button> : undefined}>
    <div className="chat">
      <div className="bubble in"><small>{t.assistant}</small>{greeting}</div>

      {ticket.data && ticket.data.messages.map((m) => m.author === 'system'
        ? <div key={m.id} className="chat-system t-foot">{m.text}</div>
        : <div key={m.id} className={'bubble ' + (m.author === 'user' ? 'out' : 'admin')}>
            {m.author !== 'user' && <small>{t.operator}</small>}{m.text}
          </div>)}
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
      <div ref={end} />
    </div>
    <div className="composer">
      <textarea rows={1} value={text} placeholder={t.supportPlaceholder} maxLength={2000}
        onChange={(e) => { setText(e.target.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = e.currentTarget.scrollHeight + 'px'; }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); } }} />
      <button type="button" className="send-btn" aria-label="Send" disabled={!text.trim() || sending} onClick={() => void send()}><Icon name="send" /></button>
    </div>
  </Screen>;
}
