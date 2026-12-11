import {useCurrency} from './Currency';
import {accountCopy} from './Access';
import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { api, orderNumber, type Order, type Session } from './model';
import type { Labels, Language } from './i18n';
import { Button } from './ui';

export function OrderAlerts({ labels, enabled }: { labels: Labels; enabled: boolean }) {
  const [notice, setNotice] = useState<Order>();
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let previous: Order[] | undefined;
    async function check() {
      if (document.hidden) return;
      const orders = await api<Order[]>('/orders').catch(() => null);
      if (!orders || !active) return;
      const changed = orders.find(order => previous?.some(old => old.id === order.id && old.status !== order.status));
      if (changed) setNotice(changed);
      previous = orders;
    }
    void check();
    const timer = setInterval(check, 15000);
    document.addEventListener('visibilitychange', check);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [enabled]);
  return notice && enabled ? <div className="alert-row" role="status">
    <a href={'#order/' + notice.id} onClick={() => setNotice(undefined)}>{labels.orderNo} {orderNumber(notice.id)} · {notice.serviceKind&&notice.status==='closed'?(labels.back==='Назад'?'Ваш заказ выполнен':'Фармоиши шумо иҷро шуд'):labels[notice.status]}</a>
    <Button variant="compact" icon="cross" aria-label={labels.close} onClick={() => setNotice(undefined)} />
  </div> : null;
}

export function Profile({ labels: t, session, lang, language, mode, theme, refresh, animation, changeAnimation, settings=false }: {
  animation:boolean; changeAnimation:(value:boolean)=>void; settings?: boolean; labels: Labels; session: Session; lang: Language; language: (lang: Language) => void;
  mode: string; theme: (value: string) => void; refresh: () => void;
}) {
  const currency=useCurrency();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [confirm, setConfirm] = useState(false);
  async function update(logout = false) {
    setBusy(true);
    setError(false);
    try {
      if (logout) {
        await api(session.channel==='web'?'/access/logout':'/logout', 'POST', {});
        for (const key of Object.keys(sessionStorage)) {
          if (key.startsWith('dukoncha-pending-order-')) sessionStorage.removeItem(key);
        }
        window.location.replace(location.pathname);
      } else {
        await api('/profile', 'PATCH', { notifications: !session.notifications });
        refresh();
      }
    } catch { setError(true); } finally { setBusy(false); }
  }
  return <div className="profile">
    <h1>{settings?accountCopy[lang].preferences:t.profile}</h1>
    {!settings && <><div className="identity">
      {session.avatar ? <img width="56" height="56" referrerPolicy="no-referrer" src={session.avatar} alt="" /> : <span className="initials">{session.name?.trim().split(/\s+/).map(v=>v[0]).slice(0,2).join('') || <Icon name="user" />}</span>}
      <div><strong>{session.name || (session.demo ? t.local : t.profile)}</strong>
        <small>{session.demo ? t.demo + ' · ' + t.localSession : t.signed}{session.username && ' · @'+session.username}</small></div>
    </div>
    <div className="settings">{(['orders','security','preferences','help'] as const).map(key=><Button key={key} href={'#'+key}><Icon name={key==='orders'?'package':key==='security'?'lock':key==='preferences'?'sun':'headset'}/>{accountCopy[lang][key]}<Icon name="next"/></Button>)}{session.channel==='web' && <Button href="#wallet">{accountCopy[lang].wallet}<Icon name="next"/></Button>}</div></>}
    {settings && <><section className="preference-group" aria-labelledby="language-heading">
      <h2 id="language-heading">{t.language}</h2>
      <div className="language-choice">
        {(['ru','tj'] as const).map(key => <Button key={key} aria-pressed={lang === key} onClick={() => language(key)}>
          {key === 'ru' ? 'Русский' : 'Тоҷикӣ'}<span className="choice-check">{lang === key && <Icon name="check" />}</span>
        </Button>)}
      </div>
    </section>
    <section className="preference-group" aria-labelledby="theme-heading">
      <h2 id="theme-heading">{t.themeMode}</h2>
      <div className="theme-choices">
        {(['system','light','dark'] as const).map(key => <Button key={key} aria-pressed={mode === key} onClick={() => theme(key)}>
          <span className={'palette palette-' + key} aria-hidden="true"><span /></span>
          <span>{t[key]}</span><span className="choice-check">{mode === key && <Icon name="check" />}</span>
        </Button>)}
      </div>
    </section>
    <section className="preference-group"><h2>{lang==='ru'?'Валюта цен':'Асъори нархҳо'}</h2><div className="currency-options">{(['TJS','USD','RUB'] as const).map(code=><Button key={code} aria-pressed={currency.currency===code} onClick={()=>currency.choose(code)}><strong>{code}</strong><small>{code==='TJS'?(lang==='ru'?'Сомони':'Сомонӣ'):code==='USD'?(lang==='ru'?'Доллары':'Доллар'):(lang==='ru'?'Рубли':'Рубл')}</small>{currency.currency===code&&<Icon name="check"/>}</Button>)}</div><p className="currency-note">{lang==='ru'?'Пересчёт справочный. Переводы — в TJS, платежи Telegram — в XTR.':'Ҳисоб тахминӣ аст. Интиқол бо TJS, пардохти Telegram бо XTR.'} {currency.rates&&<a href={currency.rates.source} target="_blank" rel="noreferrer">НБТ · {currency.rates.date}</a>}</p></section>
    <div className="settings"><label>{lang==='ru'?'Анимация запуска':'Аниматсияи оғоз'}<input type="checkbox" role="switch" checked={animation} onChange={e=>changeAnimation(e.target.checked)}/></label></div>
    </>}<div className="settings">
      <label><Icon name="bell" />{t.notify}<input type="checkbox" role="switch" checked={session.notifications}
        disabled={busy} onChange={() => update()} /></label>
    </div>
    <div className="settings">
      <Button icon="star" href="#bonuses">{t.bonuses}<Icon name="next" /></Button>
      <Button icon="share" href="#invite">{t.invite}<Icon name="next" /></Button>
    </div>
    {<>{confirm && <p className="muted">{t.logoutHint}</p>}
      <Button loading={busy} onClick={() => confirm ? update(true) : setConfirm(true)}>{session.demo?t.logout:lang==='ru'?'Выйти':'Баромадан'}</Button>
      {confirm && <Button onClick={() => setConfirm(false)}>{t.close}</Button>}</>}
    {error && <p role="alert">{t.network}</p>}
  </div>;
}
