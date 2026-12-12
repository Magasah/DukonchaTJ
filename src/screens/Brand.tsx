/**
 * Бренд: векторный логотип (обведён по «Кремовой эмблеме»), заставка при запуске и экран обязательной подписки.
 * Логотип из трёх деталей — буква D, навес и витрина, — поэтому анимируется по частям, а не одной картинкой.
 */
import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { useOnResume } from '../lib/hooks';
import { haptic, openLink } from '../lib/telegram';
import { Button, Card, Icon, Screen, Tile, errorText, useApp } from '../ui';

const D = 'M282 278L274 286L267 296L260 311L257 325L257 936L262 956L273 975L284 986L294 993L311 1000L320 1002L328 1002L329 1003L654 1003L655 1002L671 1002L672 1001L680 1001L681 1000L705 997L726 992L748 985L770 976L799 961L824 945L848 927L864 913L895 881L918 852L940 818L958 783L970 753L980 720L980 716L987 688L989 668L990 667L990 657L991 656L992 607L991 606L990 580L989 579L989 571L988 570L985 548L976 513L961 473L941 434L923 406L897 373L879 354L847 326L826 311L806 299L777 285L759 279L756 277L724 268L698 263L670 261L669 260L323 260L322 261L312 262L301 266L290 272Z';
const AWNING = 'M343 557L347 547L390 478L401 468L414 463L421 463L422 462L426 463L575 463L576 462L612 462L613 463L628 463L629 462L635 462L636 463L648 463L649 462L659 462L660 463L763 463L764 462L765 463L776 464L785 468L797 479L839 548L842 557L842 568L839 578L831 592L822 601L813 607L803 612L790 616L785 616L778 618L754 618L753 617L743 616L726 610L708 599L691 582L684 572L680 563L678 562L673 571L664 583L650 597L637 606L617 615L609 617L589 619L588 618L580 618L566 615L555 611L541 603L533 597L522 586L514 575L507 562L493 584L480 597L469 605L456 612L434 618L419 619L418 618L406 618L392 615L378 610L362 600L354 592L345 576L343 566Z';
const BOX = 'M820 655L820 660L821 661L821 791L820 792L820 798L817 807L810 819L802 827L795 832L780 838L775 838L774 839L407 839L397 836L386 830L373 817L368 808L365 799L365 794L364 793L364 656L366 654L386 665L402 670L413 671L414 672L440 672L459 668L480 659L495 649L511 635L519 644L530 653L554 666L580 672L601 672L602 671L609 671L619 669L636 663L654 653L675 634L678 634L689 646L711 661L729 668L742 671L770 672L771 671L783 670L801 664L818 654Z';

/** Логотип без фона: кремовая D с вырезами цвета фона. */
export function BrandMark({ size = 96, animated = false }: { size?: number; animated?: boolean }) {
  return <svg className={'brand-mark' + (animated ? ' animated' : '')} width={size} height={size} viewBox="217 220 816 824" aria-label="Дӯконча" role="img">
    <defs>
      <clipPath id="brand-d"><path d={D} /></clipPath>
      <linearGradient id="brand-shine" x1="0" x2="1" y1="0" y2="0">
        <stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset=".5" stopColor="#fff" stopOpacity=".55" /><stop offset="1" stopColor="#fff" stopOpacity="0" />
      </linearGradient>
    </defs>
    <path className="bm-d" d={D} />
    <g clipPath="url(#brand-d)">
      <path className="bm-awning" d={AWNING} />
      <path className="bm-box" d={BOX} />
      {animated && <rect className="bm-shine" x="-120" y="200" width="260" height="900" fill="url(#brand-shine)" transform="skewX(-18)" />}
    </g>
  </svg>;
}

/* ---------- заставка ---------- */
const SPLASH_KEY = 'dk-splash';           // 'off' — выключена в профиле
const SOUND_KEY = 'dk-splash-sound';      // 'off' — без звука
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* приватный режим */ } };
export const splashPrefs = {
  enabled: () => read(SPLASH_KEY) !== 'off',
  sound: () => read(SOUND_KEY) !== 'off',
  setEnabled: (v: boolean) => write(SPLASH_KEY, v ? 'on' : 'off'),
  setSound: (v: boolean) => write(SOUND_KEY, v ? 'on' : 'off'),
};

/**
 * Показывается один раз за открытие Mini App (~1,8 с), пока под ней грузятся данные. Тап — пропустить.
 * Не показывается, если выключена в профиле или в системе включено «уменьшить движение».
 */
// Решаем один раз при загрузке страницы (а не в рендере: StrictMode рендерит дважды).
const showSplash = (() => {
  let shown = false;
  try { shown = sessionStorage.getItem('dk-splash-shown') === '1'; sessionStorage.setItem('dk-splash-shown', '1'); } catch { /* ignore */ }
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return !shown && !reduced && splashPrefs.enabled();
})();

export function Splash() {
  const [phase, setPhase] = useState<'on' | 'out' | 'gone'>(showSplash ? 'on' : 'gone');
  const started = useRef(false);
  useEffect(() => {
    if (phase !== 'on' || started.current) return;
    started.current = true;
    if (splashPrefs.sound()) {
      const audio = new Audio('/brand/splash.mp3');
      audio.volume = 0.55;
      audio.play().catch(() => { /* без касания экрана iOS не даёт звук — и ладно */ });
    }
    setTimeout(() => setPhase((p) => (p === 'on' ? 'out' : p)), 1650);
    setTimeout(() => setPhase('gone'), 2000);
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  if (phase === 'gone') return null;
  const word = 'Дӯконча';
  return <div className={'splash' + (phase === 'out' ? ' out' : '')} onClick={() => setPhase('gone')} aria-hidden="true">
    <div className="splash-glow" />
    <BrandMark size={112} animated />
    <div className="splash-word">{[...word].map((ch, i) => <span key={i} style={{ animationDelay: `${700 + i * 45}ms` }}>{ch}</span>)}</div>
    <div className="splash-tag">Stars · Premium · Steam · Games</div>
  </div>;
}

/* ---------- обязательная подписка ---------- */
export function SubscribeGate({ channel, done }: { channel: string; done(): void }) {
  const { t, toast } = useApp();
  const [checking, setChecking] = useState(false);
  const opened = useRef(false);
  const url = `https://t.me/${channel}`;
  async function check(silent = false) {
    setChecking(true);
    try {
      const r = await api<{ ok: boolean }>('/me/subscription', { body: {} });
      if (r.ok) { haptic.ok(); toast(t.subThanks); done(); return; }
      if (!silent) { haptic.error(); toast(t.subNotYet, 'error'); }
    } catch (error) {
      if (!silent && !(error instanceof ApiError && error.code === 'rate')) toast(errorText(t, error), 'error');
    } finally { setChecking(false); }
  }
  // Вернулся из канала в Mini App — проверяем сами, без лишнего нажатия.
  useOnResume(() => { if (opened.current) void check(true); });
  return <Screen tabs={false}>
    <div className="sub-hero">
      <video src="/brand/welcome.mp4" poster="/brand/welcome-poster.webp" autoPlay muted loop playsInline preload="auto" />
    </div>
    <div className="full-center" style={{ minHeight: 'auto', padding: '0 8px' }}>
      <h1 className="t-title">{t.subTitle}</h1>
      <p className="t-sub" style={{ margin: 0 }}>{t.subText}</p>
    </div>
    <Card tight>
      <div className="perk"><Tile icon="tag" tone="red" /><span className="t-body">{t.subPerk1}</span></div>
      <div className="perk"><Tile icon="gamepad" tone="indigo" /><span className="t-body">{t.subPerk2}</span></div>
      <div className="perk"><Tile icon="bank" tone="green" /><span className="t-body">{t.subPerk3}</span></div>
    </Card>
    <Button variant="secondary" icon={<Icon name="send" />} onClick={() => { opened.current = true; haptic.tap(); openLink(url); }}>{t.subOpen} · @{channel}</Button>
    <Button busy={checking} onClick={() => check()}>{t.subCheck}</Button>
  </Screen>;
}
