/**
 * Аватарка: сначала фото из Telegram (initData), если его нет или не загрузилось — через бота (/api/avatar/:id),
 * иначе — первая буква имени. Своё фото видит каждый, чужие — только админ (проверяет сервер).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { imageUrl } from '../lib/api';

export function Avatar({ id, url, fallback, className = 'avatar', style }: { id: string; url?: string | null; fallback: ReactNode; className?: string; style?: React.CSSProperties }) {
  const [src, setSrc] = useState(url || '');
  const [tried, setTried] = useState(false);
  useEffect(() => { setSrc(url || ''); setTried(false); }, [url, id]);
  useEffect(() => {
    if (src || tried) return;
    let live = true, made = '';
    setTried(true);
    imageUrl('/avatar/' + id).then((u) => { made = u; if (live) setSrc(u); else URL.revokeObjectURL(u); }).catch(() => {});
    return () => { live = false; if (made && !src) URL.revokeObjectURL(made); };
  }, [src, tried, id]);
  return <span className={className} style={style}>
    {src ? <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setSrc('')} /> : fallback}
  </span>;
}
