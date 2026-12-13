/**
 * «Дӯконча на главном экране»: ярлык Mini App на телефоне, как обычное приложение.
 * Не мешает: карточка на главной появляется только после первого заказа, один раз; крестик — больше никогда.
 * Всегда доступно в профиле, пока ярлыка нет.
 */
import { useEffect, useState } from 'react';
import { haptic, homeScreen, tg, type HomeStatus } from '../lib/telegram';

const isPhone = () => !!tg && /^(android|ios)/.test(tg.platform);
import { Button, Icon, Row, Tile, useApp } from '../ui';

const HIDE = 'dk-install-hidden', ORDERED = 'dk-ordered';
const read = (k: string) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const write = (k: string) => { try { localStorage.setItem(k, '1'); } catch { /* приватный режим — просто не запомним */ } };
/** Отметка «уже покупал» — после неё на главной можно один раз предложить ярлык. */
export const markOrdered = () => write(ORDERED);

function useHomeStatus() {
  const [status, setStatus] = useState<HomeStatus | 'checking'>('checking');
  useEffect(() => { homeScreen.check(setStatus); }, []);
  return [status, setStatus] as const;
}

/** Мягкая карточка на главной: один раз, после первой покупки, только на телефоне. */
export function InstallCard() {
  const { t, toast } = useApp();
  const [status, setStatus] = useHomeStatus();
  const [hidden, setHidden] = useState(() => read(HIDE) || !read(ORDERED));
  if (hidden || (status !== 'missed' && status !== 'unknown') || !isPhone()) return null;
  const close = () => { haptic.tap(); write(HIDE); setHidden(true); };
  const add = () => { haptic.tap(); homeScreen.add(() => { haptic.ok(); setStatus('added'); write(HIDE); toast(t.installDone); }); };
  return <div className="card install-card">
    <img src="/Dukoncha-logo/avatar-512.png" alt="" />
    <div className="grow">
      <span className="t-headline">{t.installTitle}</span>
      <span className="t-foot">{t.installText}</span>
      <Button small variant="secondary" onClick={add} icon={<Icon name="plus" />}>{t.installBtn}</Button>
    </div>
    <button type="button" className="install-close" aria-label="×" onClick={close}><Icon name="close" size={16} /></button>
  </div>;
}

/** Строка в профиле — всегда под рукой, пока ярлыка нет. */
export function InstallRow() {
  const { t, toast } = useApp();
  const [status, setStatus] = useHomeStatus();
  // iPhone часто отвечает «unknown» — добавить всё равно можно. «unsupported» на телефоне = старый Telegram: подскажем обновить.
  if (status === 'checking') return null;
  if (status === 'unsupported') return isPhone() ? <Row icon={<Tile icon="refresh" tone="gray" />} title={t.installRow} sub={t.installUpdate} /> : null;
  if (status === 'added') return <Row icon={<Tile icon="check" tone="green" />} title={t.installAdded} />;
  return <Row onClick={() => { haptic.tap(); homeScreen.add(() => { haptic.ok(); setStatus('added'); write(HIDE); toast(t.installDone); }); }}
    icon={<Tile icon="plus" tone="blue" />} title={t.installRow} sub={t.installText} />;
}
