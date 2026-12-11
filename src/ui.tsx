import {DisplayPrice} from './Currency';
import { useEffect, useState, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ComponentProps, type ReactNode } from 'react';
import { Icon } from './Icon';
import type { Labels } from './i18n';
import { api, errorCode, money } from './model';

export function useResource<T>(path: string) {
  const [state, setState] = useState<{ data?: T; error?: string }>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    api<T>(path).then(
      (data) => { if (active) setState({ data }); },
      (error) => { if (active) setState({ error: errorCode(error) }); },
    );
    return () => { active = false; };
  }, [path, revision]);
  return { ...state, refresh: (quiet:unknown=false) => { if(quiet!==true)setState({}); setRevision((value) => value + 1); } };
}

export function Price({ amount, labels, xtr, settlement=false }: { amount: number; labels: Labels; xtr?:number; settlement?:boolean }) {
  if(xtr) return <span className="money"><strong>{xtr}</strong>{'\u00A0'}<span>XTR</span></span>;
  return <DisplayPrice amount={amount} baseLabel={labels.currency} settlement={settlement}/>;
}

type ButtonAppearance = {
  variant?: 'primary' | 'secondary' | 'compact';
  icon?: ComponentProps<typeof Icon>['name'];
  wide?: boolean;
  children?: ReactNode;
};
type ButtonProps = ButtonAppearance & (
  | (AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; loading?: never })
  | (ButtonHTMLAttributes<HTMLButtonElement> & { href?: never; loading?: boolean })
);

export function Button(props: ButtonProps) {
  const { variant = 'secondary', icon, wide, children, className, ...control } = props;
  const classes = ['button', variant, wide && 'wide', className].filter(Boolean).join(' ');
  const content = <span className="button-content">{icon && <Icon name={icon} />}{children}</span>;
  if (control.href !== undefined) {
    return <a {...control} className={classes}>{content}</a>;
  }
  const { loading, disabled, type = 'button', ...button } = control;
  return <button {...button} type={type} className={classes} disabled={disabled || loading} aria-busy={loading || undefined}>
    {content}
    {loading && <span className="button-spinner" aria-hidden="true" />}
  </button>;
}

export function Notice({ title, children, action, error }: { title: string; children?: ReactNode; action?: ReactNode; error?: boolean }) {
  return <div className="notice" role={error ? 'alert' : 'status'}>
    <strong>{title}</strong>
    {children && <p>{children}</p>}
    {action}
  </div>;
}

export function errorText(code: string, labels: Labels) {
  if (code === 'unavailable') return labels.sold;
  return Object.hasOwn(labels, code) ? labels[code as keyof Labels] : labels.server;
}

export function LoadState({ labels, error, retry }: { labels: Labels; error?: string; retry: () => void }) {
  if (!error) return <p className="muted" role="status">{labels.loading}</p>;
  return <Notice error title={errorText(error, labels)} action={<Button onClick={retry}>{labels.retry}</Button>} />;
}
