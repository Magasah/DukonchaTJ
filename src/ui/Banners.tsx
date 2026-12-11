import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { openLink, haptic } from '../lib/telegram';
import { useApp, type Banner } from './index';

/** Карусель баннеров как в маркетплейсах: свайп, автопрокрутка 5 с, пометка «Реклама» для рекламных. */
export function Banners({ items }: { items: Banner[] }) {
  const { t } = useApp();
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const touched = useRef(0);

  useEffect(() => {
    if (items.length < 2) return;
    const timer = setInterval(() => {
      const el = track.current;
      if (!el || document.visibilityState !== 'visible' || Date.now() - touched.current < 6000) return;
      const next = (Math.round(el.scrollLeft / el.clientWidth) + 1) % items.length;
      el.scrollTo({ left: next * (el.clientWidth + 12), behavior: 'smooth' });
    }, 5000);
    return () => clearInterval(timer);
  }, [items.length]);

  if (!items.length) return null;
  const open = (b: Banner) => {
    haptic.tap();
    void api(`/banners/${b.id}/click`, { body: {} }).catch(() => {});
    if (b.link.startsWith('#')) location.hash = b.link; else if (b.link) openLink(b.link);
  };
  return <section className="banners">
    <div className="banner-track" ref={track} onTouchStart={() => { touched.current = Date.now(); }}
      onScroll={(e) => { const el = e.currentTarget; setIndex(Math.round(el.scrollLeft / (el.clientWidth + 12))); }}>
      {items.map((b, i) => <button key={b.id} type="button" className="banner" onClick={() => open(b)} aria-label={b.title}>
        <img src={b.image} alt="" loading={i ? 'lazy' : 'eager'} decoding="async" />
        {b.is_ad && <span className="banner-ad">{t.ad}{b.advertiser ? ' · ' + b.advertiser : ''}</span>}
        {(b.title || b.subtitle) && <span className="banner-text">{b.title && <b>{b.title}</b>}{b.subtitle && <span>{b.subtitle}</span>}</span>}
      </button>)}
    </div>
    {items.length > 1 && <div className="dots">{items.map((b, i) => <i key={b.id} className={i === index ? 'on' : ''} />)}</div>}
  </section>;
}
