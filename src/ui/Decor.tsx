/**
 * Праздничное оформление (DESIGN.md §4). Лёгкое: один canvas, ≤40 частиц, 30 кадров/с,
 * пауза в фоне, ничего не перехватывает касания. prefers-reduced-motion → без падающих частиц.
 */
import { useEffect, useRef } from 'react';
import type { Season } from './index';

type Particle = { x: number; y: number; r: number; vx: number; vy: number; a: number; va: number; o: number };

const palette: Record<Exclude<Season, 'default'>, (dark: boolean) => string[]> = {
  winter: (dark) => dark ? ['#ffffff', '#dbeeff'] : ['#9cc8ec', '#bcdcf5'],
  spring: () => ['#ffb7cf', '#ffd1e0', '#ffc2d6'],
  summer: () => ['#ffd75e', '#ffe9a3'],
  autumn: () => ['#e8743b', '#f2a33a', '#c9502b'],
};

export function SeasonEffects({ season }: { season: Season }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (season === 'default' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const el = canvas.current!;
    const ctx = el.getContext('2d')!;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    let w = 0, h = 0, frame = 0, last = 0, running = true;
    const resize = () => { w = innerWidth; h = innerHeight; el.width = w * dpr; el.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); };
    resize();
    const count = Math.min(season === 'summer' ? 14 : 36, Math.round(w / (season === 'winter' ? 11 : 22)));
    const rand = (a: number, b: number) => a + Math.random() * (b - a);
    const spawn = (top: boolean): Particle => ({
      x: rand(0, w), y: top ? rand(-40, -5) : rand(0, h),
      r: season === 'winter' ? rand(1.2, 3.2) : season === 'summer' ? rand(1, 2.2) : rand(4, 7),
      vx: rand(-0.25, 0.25), vy: season === 'summer' ? rand(-0.08, 0.08) : rand(0.35, 1.0),
      a: rand(0, Math.PI * 2), va: rand(-0.02, 0.02), o: rand(0.45, 0.9),
    });
    const parts = Array.from({ length: count }, () => spawn(false));
    const dark = document.documentElement.dataset.theme === 'dark';
    const colors = palette[season](dark);

    function draw(time: number) {
      if (!running) return;
      frame = requestAnimationFrame(draw);
      if (time - last < 33) return;  // ~30 кадров/с хватает для снега и бережёт батарею
      const step = Math.min(3, (time - last) / 16.7); last = time;
      ctx.clearRect(0, 0, w, h);
      parts.forEach((p, i) => {
        p.a += p.va * step; p.y += p.vy * step; p.x += (p.vx + Math.sin(p.a) * 0.3) * step;
        if (p.y > h + 10 || p.x < -20 || p.x > w + 20) parts[i] = spawn(true);
        ctx.globalAlpha = season === 'summer' ? p.o * (0.5 + 0.5 * Math.sin(time / 700 + i)) : p.o;
        ctx.fillStyle = colors[i % colors.length];
        ctx.beginPath();
        if (season === 'winter' || season === 'summer') ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        else ctx.ellipse(p.x, p.y, p.r, p.r * 0.55, p.a, 0, Math.PI * 2);
        ctx.fill();
      });
    }
    const visibility = () => {
      running = document.visibilityState === 'visible';
      cancelAnimationFrame(frame);
      if (running) { last = performance.now(); frame = requestAnimationFrame(draw); }
    };
    frame = requestAnimationFrame(draw);
    addEventListener('resize', resize);
    document.addEventListener('visibilitychange', visibility);
    return () => { running = false; cancelAnimationFrame(frame); removeEventListener('resize', resize); document.removeEventListener('visibilitychange', visibility); };
  }, [season]);
  if (season === 'default') return null;
  return <canvas ref={canvas} className="season-canvas" aria-hidden="true" />;
}

/** Гирлянда сверху главной: SVG + CSS-мерцание (без JS-анимации). */
export function Garland() {
  const bulbs = 13;
  const colors = ['#ff4d4d', '#ffd23f', '#3ddc84', '#4da3ff', '#ff7bd1'];
  return <div className="garland" aria-hidden="true">
    <svg viewBox="0 0 390 34" preserveAspectRatio="none">
      <path d="M0 6 Q 15 20 30 6 T 60 6 T 90 6 T 120 6 T 150 6 T 180 6 T 210 6 T 240 6 T 270 6 T 300 6 T 330 6 T 360 6 T 390 6" fill="none" stroke="var(--garland-wire)" strokeWidth="1.4" />
    </svg>
    {Array.from({ length: bulbs }, (_, i) => <i key={i} style={{ left: `${(i + 0.5) * (100 / bulbs)}%`, background: colors[i % colors.length], color: colors[i % colors.length], animationDelay: `${(i % 4) * 0.6}s` }} />)}
  </div>;
}
