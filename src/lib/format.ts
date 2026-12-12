const whole = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
const cents = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** дирамы → «98,50 TJS» */
export const tjs = (dirams: number) => `${(dirams % 100 ? cents : whole).format(dirams / 100)} TJS`;
export const num = (n: number) => whole.format(n);
export const rub = (n: number) => `${whole.format(n)} ₽`;
/** «12,5» / «12.50» → 1250 дирам; null, если ввод неверный */
export function parseMoney(text: string): number | null {
  const clean = text.replace(/\s/g, '').replace(',', '.');
  if (!/^\d{1,7}(\.\d{0,2})?$/.test(clean)) return null;
  const [a, b = ''] = clean.split('.');
  return Number(a) * 100 + Number((b + '00').slice(0, 2));
}
export const moneyInput = (dirams: number) => (dirams % 100 ? (dirams / 100).toFixed(2).replace('.', ',') : String(dirams / 100));
export const locale = (lang: 'ru' | 'tj' | 'en') => (lang === 'tj' ? 'tg-TJ' : lang === 'en' ? 'en-GB' : 'ru-RU');
export function date(iso: string, lang: 'ru' | 'tj' | 'en') {
  const d = new Date(iso);
  return d.toLocaleString(locale(lang), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
