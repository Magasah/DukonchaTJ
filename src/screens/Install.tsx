/**
 * «Дӯконча на главном экране»: ярлык Mini App на телефоне, как обычное приложение.
 * Как в других Mini App: при первом заходе на главную (через пару секунд) Telegram сам показывает окно
 * «Добавить на главный экран?» — ровно один раз за всё время. Отказался — дальше не навязываем:
 * остаётся карточка на главной с крестиком (скрыть навсегда) и строка в профиле.
 */
import { useEffect, useState } from 'react';
import { haptic, homeScreen, tg, type HomeStatus } from '../lib/telegram';
import { Button, Icon, Row, Tile, useApp } from '../ui';

const HIDE = 'dk-install-hidden', ASKED = 'dk-install-asked', ORDERED = 'dk-ordered';
const isPhone = () => !!tg && /^(android|ios)/.test(tg.platform);
const read = (k: string) => { try { return localStorage.getItem(k) === '1'; } catch { return false; } };
const write = (k: string) => { try { localStorage.setItem(k, '1'); } catch { /* приватный режим — просто не запомним */ } };
/** Отметка «уже покупал» (для статистики поведения; предложение ярлыка от неё больше не зависит). */
export const markOrdered = () => write(ORDERED);

function useHomeStatus() {
  const [status, setStatus] = useState<HomeStatus | 'checking'>('checking');
  useEffect(() => { homeScreen.check(setStatus); }, []);
  return [status, setStatus] as const;
}
const canAdd = (s: HomeStatus | 'checking') => s === 'missed' || s === 'unknown';

/** Главная: один раз — родное окно Telegram «Добавить на главный экран», потом мягкая карточка с крестиком. */
export function InstallCard() {
  const { t, toast } = useApp();
  const [status, setStatus] = useHomeStatus();
  const [hidden, setHidden] = useState(() => read(HIDE));
  const added = () => { haptic.ok(); setStatus('added'); write(HIDE); setHidden(true); toast(t.installDone); };

  useEffect(() => {
    if (!isPhone() || !canAdd(status) || read(ASKED) || read(HIDE)) return;
    // Даём человеку увидеть магазин, потом спрашиваем. Если ушёл с главной раньше — не спрашиваем сейчас.
    const timer = setTimeout(() => { write(ASKED); homeScreen.add(added); }, 2500);
    return () => clearTimeout(timer);
  }, [status]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (hidden || !canAdd(status) || !isPhone() || !read(ASKED)) return null;
  const close = () => { haptic.tap(); write(HIDE); setHidden(true); };
  return <div className="card install-card">
    <img src="/Dukoncha-logo/avatar-512.png" alt="" />
    <div className="grow">
      <span className="t-headline">{t.installTitle}</span>
      <span className="t-foot">{t.installText}</span>
      <Button small variant="secondary" onClick={() => { haptic.tap(); homeScreen.add(added); }} icon={<Icon name="plus" />}>{t.installBtn}</Button>
    </div>
    <button type="button" className="install-close" aria-label="×" onClick={close}><Icon name="close" size={16} /></button>
  </div>;
}

/** Строка в профиле — всегда под рукой, пока ярлыка нет. */
export function InstallRow() {
  const { t, toast } = useApp();
  const [status, setStatus] = useHomeStatus();
  if (status === 'checking') return null;
  // «unsupported» на телефоне = старый Telegram: подскажем обновить. На компьютере ярлыков нет — строку не показываем.
  if (status === 'unsupported') return isPhone() ? <Row icon={<Tile icon="refresh" tone="gray" />} title={t.installRow} sub={t.installUpdate} /> : null;
  if (status === 'added') return <Row icon={<Tile icon="check" tone="green" />} title={t.installAdded} />;
  return <Row onClick={() => { haptic.tap(); homeScreen.add(() => { haptic.ok(); setStatus('added'); write(HIDE); toast(t.installDone); }); }}
    icon={<Tile icon="plus" tone="blue" />} title={t.installRow} sub={t.installText} />;
}
