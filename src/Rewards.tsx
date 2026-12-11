import { useState } from 'react';
import { Button, LoadState, useResource } from './ui';
import type { Labels } from './i18n';

type Summary = {
  link: string; invited: number; buyers: number; pending: number; confirmed: number; reversed: number;
  history: { event: 'refund' | 'cancelled' | 'earned'; delta: number; createdAt: string; rate: number }[];
};

export function Rewards({ invite, demo, labels: t }: { invite: boolean; demo: boolean; labels: Labels }) {
  const state = useResource<Summary>('/rewards');
  const [copied,setCopied] = useState(false);
  const data = state.data;
  if (!data) return <LoadState labels={t} error={state.error} retry={state.refresh} />;
  const link = data.link && new URL(data.link,location.origin).href;
  return <div className="reward">
    <h1>{invite ? t.invite : t.bonuses}</h1>
    {demo && <span className="demo-label">{t.demo}</span>}
    <dl className="specs">
      {(invite ? ['invited','buyers'] as const : ['pending','confirmed','reversed'] as const).map(key =>
        <div key={key}><dt>{t[key]}</dt><dd>{data[key]}</dd></div>)}
    </dl>
    <p className="muted">{demo ? t.rules : t.pointsNote}</p>
    {invite ? link ? <>
      <p className="invite-link">{link}</p>
      <Button variant="primary" wide icon="share" onClick={async () => {
        try { await navigator.clipboard.writeText(link); setCopied(true); }
        catch { window.getSelection()?.selectAllChildren(document.querySelector('.invite-link')!); }
      }}>{copied ? t.copied : t.copyLink}</Button></> : <p>{t.offline}</p> :
      <><h2>{t.history}</h2>
        {data.history.length ? <dl className="specs">{data.history.map((event,i) =>
          <div key={i}><dt>{t[event.event]} · {event.rate}%<br />{event.createdAt} UTC</dt><dd>{event.delta}</dd></div>)}</dl>
          : <p className="muted">{t.noEvents}</p>}
      </>}
  </div>;
}
