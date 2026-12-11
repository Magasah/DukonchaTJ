const whole = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** 9850 → "98,50 TJS", 10000 → "100 TJS" */
export const tjs = (dirams: number) => `${(dirams % 100 ? cents : whole).format(dirams / 100)} TJS`;
export const esc = (text: unknown) => String(text ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
