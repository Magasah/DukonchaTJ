/* Компоненты дизайн-системы (DESIGN.md §2). Экраны собираются только из них. */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';
import type { Dict, Lang } from '../i18n';
import { ApiError } from '../lib/api';
import { haptic } from '../lib/telegram';
import { navBack } from '../lib/hooks';
export { Icon };

/* ---------- контекст приложения ---------- */
export type Season = 'default' | 'winter' | 'spring' | 'summer' | 'autumn';
export type AppConfig = { season: Season; effects: boolean; maintenance: boolean; maintenanceText: string; supportGreeting?: string;
  contacts?: { email: string; telegram: string; channel: string; instagram: string; tiktok: string }; requiredChannel?: string; seller?: { name: string; inn: string; city: string } };
export type Me = {
  user: { id: string; username: string; first_name: string; last_name: string; photo_url: string; lang: Lang; lang_chosen?: boolean; blocked: boolean; block_reason: string };
  balance: number; coins: number; coinsEnabled: boolean; fee?: { fixed: number; bps: number }; charges?: number; fixOrder?: number | null; isAdmin: boolean; support: string; supportUnread: number; app: AppConfig; botUsername?: string;
  subscription: { channel: string; ok: boolean };
  needsTerms?: boolean; termsVersion?: number; pendingReview?: { id: number; title: string; kind: string; icon: string | null } | null;
  openTopup: { id: string; status: 'draft' | 'pending'; amount: number } | null;
};
export type Banner = { id: number; title: string; subtitle: string; image: string; link: string; is_ad: boolean; advertiser: string };
type Ctx = { t: Dict; lang: Lang; me: Me; banners: Banner[]; reloadMe(): void; toast(text: string, kind?: 'ok' | 'error'): void };
export const AppContext = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(AppContext);

export function errorText(t: Dict, error: unknown): string {
  const code = error instanceof ApiError ? error.code : 'server';
  if (code === 'min_amount' && error instanceof ApiError) return t.minAmount.replace('{amount}', `${(error.data.min as number) / 100} TJS`);
  return ({ network: t.errNetwork, auth: t.errAuth, image: t.errImage, too_large: t.errImage, topup_pending: t.errPending, rate: t.errRate,
    method_paused: t.methodPaused, maintenance: t.maintenanceTitle, blocked: t.blockedTitle, terms: t.termsTitle,
    heic: t.errHeic, pdf: t.errPdf, receipt_duplicate: t.errDuplicate, otp: t.errOtp, otp_rate: t.errOtpRate, conflict: t.errDuplicate,
    missing: t.errMissing, forbidden: t.errForbidden, busy: t.errBusy,
    coins: t.errCoins, not_member: t.errNotMember, max_tickets: t.errMaxTickets, ended: t.errEnded, duplicate: t.errAlready, secret: t.errSecret, fix_limit: t.errFixLimit, coin_settings: 'Проверьте значения правил танга', purged: t.errPurged } as Record<string, string>)[code] ?? t.errServer;
}

/* ---------- экран ---------- */
export function Screen({ title, children, back, tabs = true, action, className }: { title?: ReactNode; children: ReactNode; back?: string; tabs?: boolean; action?: ReactNode; className?: string }) {
  const { t } = useApp();
  const showBack = back !== undefined && !window.Telegram?.WebApp?.initData;
  return <main className={'screen' + (tabs ? '' : ' no-tabs') + (className ? ' ' + className : '')}>
    {showBack && <a className="back-link" href={'#/' + back} onClick={(e) => { e.preventDefault(); navBack(back!); }}><Icon name="back" />{t.back}</a>}
    {(title || action) && <div className="screen-head">{title && <h1 className="t-large">{title}</h1>}{action}</div>}
    {children}
  </main>;
}

/* ---------- группы ---------- */
export function Group({ header, footer, children }: { header?: ReactNode; footer?: ReactNode; children: ReactNode }) {
  return <section className="group">
    {header && <div className="group-header t-caps">{header}</div>}
    <div className="group-body">{children}</div>
    {footer && <div className="group-footer t-foot">{footer}</div>}
  </section>;
}

type RowProps = {
  icon?: ReactNode; title: ReactNode; sub?: ReactNode; value?: ReactNode; strong?: boolean;
  href?: string; onClick?: () => void; chevron?: boolean; tone?: 'danger' | 'accent'; selected?: boolean; trailing?: ReactNode;
};
export function Row({ icon, title, sub, value, strong, href, onClick, chevron, tone, selected, trailing }: RowProps) {
  const className = ['row', icon ? 'has-icon' : '', tone ?? '', selected ? 'selected' : ''].join(' ');
  const inner = <>
    {icon}
    <span className="row-main"><span className="row-title">{title}</span>{sub && <span className="row-sub">{sub}</span>}</span>
    {value !== undefined && <span className={'row-value' + (strong ? ' strong' : '')}>{value}</span>}
    {trailing}
    {selected !== undefined && <span className="check" style={{ visibility: selected ? 'visible' : 'hidden' }}><Icon name="check" size={20} /></span>}
    {(chevron ?? !!(href || onClick)) && selected === undefined && !trailing && <span className="chev"><Icon name="chevron" size={18} /></span>}
  </>;
  if (href) return <a className={className} href={href}>{inner}</a>;
  if (onClick) return <button type="button" className={className} onClick={() => { haptic.tap(); onClick(); }}>{inner}</button>;
  return <div className={className}>{inner}</div>;
}

export function Tile({ icon, tone = 'gray', img, size }: { icon?: IconName; tone?: string; img?: string; size?: 'lg' }) {
  return <span className={`tile ${tone} ${size ?? ''}`}>{img ? <img src={img} alt="" /> : icon && <Icon name={icon} />}</span>;
}

export const Card = ({ children, tight }: { children: ReactNode; tight?: boolean }) => <div className={'card' + (tight ? ' tight' : '')}>{children}</div>;

/* ---------- ввод ---------- */
type FieldProps = {
  label?: ReactNode; aside?: ReactNode; prefix?: ReactNode; value: string; onChange(v: string): void; placeholder?: string;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'tel' | 'email'; error?: string | false; hint?: ReactNode; autoFocus?: boolean; name?: string;
};
export function Field({ label, aside, prefix, value, onChange, placeholder, inputMode = 'text', error, hint, autoFocus, name }: FieldProps) {
  return <label className="field">
    {(label || aside) && <span className="field-label"><span className="t-caps">{label}</span>{aside}</span>}
    <span className={'field-box' + (error ? ' invalid' : '')}>
      {prefix && <span className="prefix">{prefix}</span>}
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} inputMode={inputMode} name={name}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="done" autoFocus={autoFocus}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} />
    </span>
    {error ? <span className="field-error">{error}</span> : hint && <span className="field-hint t-foot">{hint}</span>}
  </label>;
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange(v: T): void }) {
  return <div className="segmented" role="group">
    {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => { haptic.tap(); onChange(o.value); }}>{o.label}</button>)}
  </div>;
}

export function Chips<T extends string | number>({ value, options, onChange, format }: { value: T | null; options: T[]; onChange(v: T): void; format?(v: T): ReactNode }) {
  return <div className="chips">
    {options.map((o) => <button key={o} type="button" className="chip" aria-pressed={o === value} onClick={() => { haptic.tap(); onChange(o); }}>{format ? format(o) : o}</button>)}
  </div>;
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange(v: boolean): void; label: string }) {
  return <span className="switch"><input type="checkbox" role="switch" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} /><span /></span>;
}

/* ---------- кнопки ---------- */
type ButtonProps = {
  children: ReactNode; onClick?: () => void | Promise<unknown>; variant?: 'primary' | 'secondary' | 'plain' | 'danger' | 'danger-fill' | 'success';
  disabled?: boolean; busy?: boolean; icon?: ReactNode; small?: boolean; href?: string; type?: 'button' | 'submit';
};
/** Кнопка с защитой от двойного нажатия: пока идёт запрос, она заблокирована. */
export function Button({ children, onClick, variant = 'primary', disabled, busy, icon, small, href, type = 'button' }: ButtonProps) {
  const [running, setRunning] = useState(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  const loading = busy || running;
  const className = `btn ${variant}${small ? ' small' : ''}`;
  if (href) return <a className={className} href={href}>{icon}{children}</a>;
  return <button type={type} className={className} disabled={disabled || loading} aria-busy={loading}
    onClick={async () => {
      if (!onClick || running) return;
      const result = onClick();
      if (result instanceof Promise) { setRunning(true); try { await result; } finally { if (live.current) setRunning(false); } }
    }}>
    {loading ? <span className="spinner" /> : icon}{children}
  </button>;
}

/* ---------- лист снизу ---------- */
export function Sheet({ title, onClose, children }: { title?: ReactNode; onClose(): void; children: ReactNode }) {
  const { t } = useApp();
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', esc); document.body.style.overflow = ''; };
  }, [onClose]);
  return <div className="sheet-scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
    <div className="sheet" role="dialog" aria-modal="true">
      <div className="sheet-handle" />
      <div className="sheet-head"><h2 className="t-title">{title}</h2><button className="icon-btn" aria-label={t.close} onClick={onClose}><Icon name="close" /></button></div>
      {children}
    </div>
  </div>;
}

/* ---------- статус ---------- */
const tones: Record<string, string> = { paid: 'warning', processing: 'info', done: 'success', cancelled: 'danger', draft: 'neutral', pending: 'warning', approved: 'success', rejected: 'danger' };
export function Status({ status, label, tone }: { status?: string; label?: string; tone?: 'success' | 'warning' | 'danger' | 'info' | 'neutral' }) {
  const { t } = useApp();
  return <span className={'status ' + (tone ?? tones[status ?? ''] ?? '')}>{label ?? (t as Record<string, string>)['st_' + status] ?? status}</span>;
}

/* ---------- пусто / загрузка / ошибка ---------- */
export function Empty({ icon, title, text, action }: { icon: IconName; title: ReactNode; text?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><Icon name={icon} /><div className="t-headline" style={{ color: 'var(--text)' }}>{title}</div>{text && <div className="t-sub">{text}</div>}{action}</div>;
}
export const Skeleton = ({ height = 120 }: { height?: number }) => <div className="skeleton" style={{ height }} />;
export function ErrorState({ error, retry }: { error: unknown; retry(): void }) {
  const { t } = useApp();
  return <Empty icon="alert" title={errorText(t, error)} action={<Button variant="secondary" small onClick={retry}>{t.retry}</Button>} />;
}
export function Notice({ icon = 'info', tone, children }: { icon?: IconName; tone?: 'warning'; children: ReactNode }) {
  return <div className={'notice ' + (tone ?? '')}><Icon name={icon} /><div className="t-sub" style={{ color: 'var(--text)' }}>{children}</div></div>;
}

/* ---------- тост ---------- */
export function useToastState() {
  const [toast, setToast] = useState<{ text: string; kind: 'ok' | 'error'; id: number } | null>(null);
  const show = useCallback((text: string, kind: 'ok' | 'error' = 'ok') => {
    kind === 'ok' ? haptic.ok() : haptic.error();
    setToast({ text, kind, id: Date.now() });
  }, []);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(null), 2600); return () => clearTimeout(timer); }, [toast]);
  const node = toast && <div className={'toast ' + toast.kind} role="status" key={toast.id}><Icon name={toast.kind === 'ok' ? 'check' : 'alert'} />{toast.text}</div>;
  return { show, node };
}

/* ---------- копирование ---------- */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const area = document.createElement('textarea');
    area.value = text; area.setAttribute('readonly', ''); area.style.position = 'fixed'; area.style.opacity = '0';
    document.body.appendChild(area); area.select();
    const ok = document.execCommand('copy'); area.remove(); return ok;
  }
}
export function CopyButton({ text }: { text: string }) {
  const { t, toast } = useApp();
  return <button type="button" className="copy-btn" aria-label={t.copy} onClick={async () => { if (await copyText(text)) toast(t.copied); }}><Icon name="copy" /></button>;
}

export const Badge = ({ n }: { n: number }) => n > 0 ? <span className="badge">{n > 99 ? '99+' : n}</span> : null;

/* ---------- таббар ---------- */
export function TabBar({ active }: { active: string }) {
  const { t } = useApp();
  const tabs: { id: string; icon: IconName; label: string }[] = [
    { id: '', icon: 'home', label: t.home }, { id: 'orders', icon: 'bag', label: t.orders },
    { id: 'wallet', icon: 'wallet', label: t.wallet }, { id: 'profile', icon: 'user', label: t.profile },
  ];
  return <nav className="tabbar">{tabs.map((tab) =>
    <a key={tab.id} href={'#/' + tab.id} aria-current={active === tab.id ? 'page' : undefined} onClick={() => haptic.tap()}><Icon name={tab.icon} />{tab.label}</a>)}
  </nav>;
}

declare global { interface Window { Telegram?: { WebApp?: { initData?: string } } } }

/** Сервисный сбор заказа — та же формула, что на сервере (сервер всё равно перепроверяет). */
export const serviceFee = (me: { fee?: { fixed: number; bps: number } }, price: number) => me.fee ? me.fee.fixed + Math.ceil(price * me.fee.bps / 10_000) : 0;
export { Battery, batteryLevel } from './Battery';
