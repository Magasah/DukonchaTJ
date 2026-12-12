/**
 * Просмотр фото на весь экран: щипок — приблизить/отдалить, двойной тап — приблизить в точке, перетаскивание приближенного фото,
 * свайп влево/вправо — следующее фото, свайп вниз или крестик — закрыть.
 * Фон не двигается: прокрутка страницы заблокирована, жесты не уходят в Telegram (touch-action: none), окно рисуется поверх всего (портал).
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

type Point = { x: number; y: number };
const MAX = 4;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

export function Lightbox({ images, start = 0, onClose, closeLabel = 'Close' }: { images: string[]; start?: number; onClose(): void; closeLabel?: string }) {
  const [index, setIndex] = useState(clamp(start, 0, images.length - 1));
  const root = useRef<HTMLDivElement>(null);
  const img = useRef<HTMLImageElement>(null);
  const view = useRef({ scale: 1, x: 0, y: 0 });
  const pointers = useRef(new Map<number, Point>());
  const g = useRef({ dist: 0, scale: 1, mid: { x: 0, y: 0 }, x: 0, y: 0, start: { x: 0, y: 0 }, moved: false, swipe: { x: 0, y: 0 } });
  const lastTap = useRef({ t: 0, x: 0, y: 0 });

  // Блокируем прокрутку страницы под окном и закрываем по Escape.
  useEffect(() => {
    const html = document.documentElement, body = document.body;
    const saved = [html.style.overflow, body.style.overflow, body.style.overscrollBehavior];
    html.style.overflow = 'hidden'; body.style.overflow = 'hidden'; body.style.overscrollBehavior = 'none';
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') setIndex((i) => Math.min(images.length - 1, i + 1));
      if (e.key === 'ArrowLeft') setIndex((i) => Math.max(0, i - 1));
    };
    document.addEventListener('keydown', key);
    // Safari: без passive:false страница всё равно пытается масштабироваться жестом
    const stop = (e: Event) => e.preventDefault();
    const el = root.current;
    el?.addEventListener('touchmove', stop, { passive: false });
    el?.addEventListener('gesturestart', stop);
    return () => {
      [html.style.overflow, body.style.overflow, body.style.overscrollBehavior] = saved;
      document.removeEventListener('keydown', key);
      el?.removeEventListener('touchmove', stop);
      el?.removeEventListener('gesturestart', stop);
    };
  }, [images.length, onClose]);

  // Новое фото — с исходного масштаба.
  useEffect(() => { view.current = { scale: 1, x: 0, y: 0 }; paint(false); }, [index]);   // eslint-disable-line react-hooks/exhaustive-deps

  function bounds(scale: number) {
    const el = img.current;
    if (!el) return { x: 0, y: 0 };
    return { x: Math.max(0, (el.offsetWidth * scale - window.innerWidth) / 2), y: Math.max(0, (el.offsetHeight * scale - window.innerHeight) / 2) };
  }
  function paint(animate: boolean, extra: Point = { x: 0, y: 0 }) {
    const el = img.current;
    if (!el) return;
    const { scale, x, y } = view.current;
    el.style.transition = animate ? 'transform 220ms cubic-bezier(.2,.8,.2,1)' : 'none';
    el.style.transform = `translate3d(${x + extra.x}px, ${y + extra.y}px, 0) scale(${scale})`;
    if (root.current) root.current.style.setProperty('--fade', String(1 - Math.min(0.6, Math.abs(extra.y) / 400)));
  }
  /** Приблизить так, чтобы точка p (от центра экрана) осталась под пальцем. */
  function zoomAt(p: Point, from: { scale: number; x: number; y: number }, scale: number) {
    const k = scale / from.scale;
    const b = bounds(scale);
    view.current = { scale, x: clamp(p.x - (p.x - from.x) * k, -b.x, b.x), y: clamp(p.y - (p.y - from.y) * k, -b.y, b.y) };
  }
  const center = (e: { clientX: number; clientY: number }) => ({ x: e.clientX - window.innerWidth / 2, y: e.clientY - window.innerHeight / 2 });
  const list = () => [...pointers.current.values()];
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) || 1;

  function down(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, center(e));
    const pts = list();
    g.current.scale = view.current.scale; g.current.x = view.current.x; g.current.y = view.current.y;
    if (pts.length === 2) {
      g.current.dist = distance(pts[0], pts[1]);
      g.current.mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      g.current.moved = true;
    } else if (pts.length === 1) {
      g.current.start = pts[0]; g.current.moved = false; g.current.swipe = { x: 0, y: 0 };
    }
  }
  function move(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, center(e));
    const pts = list();
    if (pts.length >= 2) {
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      const scale = clamp(g.current.scale * distance(pts[0], pts[1]) / g.current.dist, 1, MAX);
      zoomAt(g.current.mid, g.current, scale);
      // плюс сдвиг, если пальцы ведут фото
      const b = bounds(scale);
      view.current.x = clamp(view.current.x + mid.x - g.current.mid.x, -b.x, b.x);
      view.current.y = clamp(view.current.y + mid.y - g.current.mid.y, -b.y, b.y);
      paint(false);
      return;
    }
    const dx = pts[0].x - g.current.start.x, dy = pts[0].y - g.current.start.y;
    if (Math.hypot(dx, dy) > 8) g.current.moved = true;
    if (view.current.scale > 1.01) {
      const b = bounds(view.current.scale);
      view.current.x = clamp(g.current.x + dx, -b.x, b.x);
      view.current.y = clamp(g.current.y + dy, -b.y, b.y);
      paint(false);
    } else {
      // не приближено: по горизонтали — листаем, вниз — закрываем
      g.current.swipe = Math.abs(dx) > Math.abs(dy) ? { x: dx, y: 0 } : { x: 0, y: Math.max(0, dy) };
      paint(false, g.current.swipe);
    }
  }
  function up(e: React.PointerEvent) {
    if (!pointers.current.has(e.pointerId)) return;
    const point = pointers.current.get(e.pointerId)!;
    pointers.current.delete(e.pointerId);
    const left = list();
    if (left.length === 1) {   // убрали один палец из щипка — продолжаем двигать оставшимся
      g.current.start = left[0]; g.current.x = view.current.x; g.current.y = view.current.y; g.current.swipe = { x: 0, y: 0 };
      return;
    }
    if (left.length) return;
    const { swipe } = g.current;
    if (view.current.scale <= 1.01) {
      if (swipe.y > 110) return onClose();
      if (swipe.x < -60 && index < images.length - 1) return setIndex(index + 1);
      if (swipe.x > 60 && index > 0) return setIndex(index - 1);
    }
    if (view.current.scale < 1.05) view.current = { scale: 1, x: 0, y: 0 };
    paint(true);
    if (!g.current.moved) {   // тап: двойной — приблизить/отдалить
      const now = Date.now(), last = lastTap.current;
      if (now - last.t < 300 && Math.hypot(point.x - last.x, point.y - last.y) < 30) {
        if (view.current.scale > 1.01) view.current = { scale: 1, x: 0, y: 0 };
        else zoomAt(point, view.current, 2.5);
        paint(true);
        lastTap.current = { t: 0, x: 0, y: 0 };
      } else lastTap.current = { t: now, ...point };
    }
  }

  return createPortal(
    <div ref={root} className="lightbox" role="dialog" aria-modal="true"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <img ref={img} key={images[index]} src={images[index]} alt="" draggable={false} />
      <button type="button" className="lightbox-close" aria-label={closeLabel} onClick={onClose}><Icon name="close" /></button>
      {images.length > 1 && <div className="lightbox-count num">{index + 1} / {images.length}</div>}
    </div>,
    document.body);
}
