/**
 * «Батарейка» танга, как в Tonkeeper: вертикальная батарея, заряд снизу вверх.
 * Цвет: зелёный — заряжена, оранжевый — последние заряды, пусто — серый контур.
 */
export function Battery({ level, size = 28 }: { level: number; size?: number }) {
  const l = Math.max(0, Math.min(1, level));
  const tone = l === 0 ? 'empty' : l < 0.3 ? 'low' : 'ok';
  const h = Math.round(25 * l * 10) / 10;   // высота заряда внутри корпуса (0…25)
  return <svg className={'battery battery-' + tone} width={size * 0.64} height={size} viewBox="0 0 18 28" aria-hidden="true">
    <rect x="6" y="0.9" width="6" height="2.6" rx="1.1" className="battery-cap" />
    <rect x="1.4" y="2.9" width="15.2" height="23.7" rx="4" className="battery-body" />
    {l > 0 && <rect x="3.6" y={24.4 - h * 0.78} width="10.8" height={h * 0.78} rx="2.2" className="battery-fill" />}
    {l > 0 && <path d="M9.9 8.6 6.6 15h2.6l-1 4.6 3.3-6.4H8.9z" className="battery-bolt" />}
  </svg>;
}
/** Уровень батарейки для показа: 10 зарядов = полная. */
export const batteryLevel = (charges: number) => Math.min(1, charges / 10);
