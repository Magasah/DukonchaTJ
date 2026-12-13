import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { num, tjs } from '../lib/format';
import { go, invalidate, useQuery } from '../lib/hooks';
import { Badge, Button, Card, Empty, ErrorState, Field, Group, Icon, Row, Segmented, Skeleton, Status, Switch, errorText, useApp } from '../ui';
import type { InputType } from './Catalog';

type Calc = { cost: number; price: number; floor: number; bankFee: number; profit: number; fixedTooLow: boolean } | null;
type Cat = {
  id: string; title: string; title_tj: string; subtitle: string; subtitle_tj: string; description: string; icon: string; layout: 'packages' | 'listings';
  input_type: InputType; input_label: string; input_hint: string; delivery: 'manual' | 'code'; redeem_url: string; markup_bps: number; position: number; active: boolean;
  area: 'telegram' | 'games' | 'ai' | 'social' | 'services'; popular: boolean;
};
type Prod = {
  id: number; category_id: string; title: string; title_tj: string; description: string; description_tj: string; images: string[]; units: number | null; region: string;
  cost_kop: number | null; cost_dirams: number | null; markup_bps: number | null; price_fixed: number | null; compare_at: number | null; stock: number | null;
  sold: number; active: boolean; position: number; section?: string; calc?: Calc; problem?: '' | 'no_cost' | 'fixed_too_low' | 'sold_out' | 'cost_estimated'; cost_estimated?: boolean;
};
type Data = { categories: Cat[]; products: Prod[] };

const problems: Record<string, string> = { no_cost: 'Укажите закупку', fixed_too_low: 'Цена ниже закупки', sold_out: 'Продано', cost_estimated: 'Закупка примерная' };
const inputTypes: { value: InputType; label: string }[] = [
  { value: 'game_id', label: 'ID игрока' }, { value: 'install_id', label: 'ID установки' }, { value: 'tg_username', label: 'Username TG' }, { value: 'tg_login', label: 'Вход: Telegram' }, { value: 'tiktok_login', label: 'Вход: TikTok' }, { value: 'tiktok', label: 'Ник TikTok' }, { value: 'email', label: 'Почта аккаунта' }, { value: 'none', label: 'Не нужно' },
];
const money = (v: number | null) => v === null ? '' : String(v / 100).replace('.', ',');
const toInt = (s: string) => { const v = Math.round(Number(s.replace(',', '.').replace(/\s/g, '')) * 100); return s.trim() && Number.isFinite(v) && v > 0 ? v : null; };

/** Админка → Каталог: категории со счётчиком товаров и предупреждениями. */
export function AdminCatalogHome() {
  const data = useQuery<Data>('/admin/catalog');
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data) return <Skeleton height={300} />;
  const { categories, products } = data.data;
  return <>
    <Group footer="Товар без закупки или с ценой ниже закупки не появится в магазине — так вы никогда не продаёте в минус.">
      {categories.map((c) => {
        const list = products.filter((p) => p.category_id === c.id);
        const issues = list.filter((p) => p.problem && p.problem !== 'sold_out').length;
        return <Row key={c.id} href={'#/admin/category/' + c.id} icon={<img className="tile" src={c.icon} alt="" style={{ objectFit: 'cover' }} />}
          title={<>{c.title}{!c.active && <span className="t-foot"> · выкл</span>}</>}
          sub={`${list.filter((p) => p.active).length} в продаже из ${list.length} · наценка ${c.markup_bps / 100}%`} trailing={<Badge n={issues} />} />;
      })}
    </Group>
  </>;
}

export function AdminCategory({ id }: { id: string }) {
  const { toast, t } = useApp();
  const data = useQuery<Data>('/admin/catalog');
  const [cat, setCat] = useState<Cat | null>(null);
  const [markup, setMarkup] = useState('');
  useEffect(() => {
    const c = data.data?.categories.find((x) => x.id === id);
    if (c && !cat) { setCat(c); setMarkup(String(c.markup_bps / 100).replace('.', ',')); }
  }, [data.data, id, cat]);
  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!data.data || !cat) return <Skeleton height={300} />;
  const list = data.data.products.filter((p) => p.category_id === id);
  const set = (patch: Partial<Cat>) => setCat({ ...cat, ...patch });
  async function save(next = cat!) {
    try { data.set(await api<Data>('/admin/categories/' + id, { method: 'PUT', body: { ...next, markup_bps: Math.round(Number(markup.replace(',', '.')) * 100) || 0 } })); invalidate('/shop'); toast(t.saved); }
    catch (error) { toast(errorText(t, error), 'error'); }
  }
  return <>
    <Button icon={<Icon name="plus" />} onClick={() => go(`admin/product/new?cat=${id}`)}>{cat.layout === 'listings' ? 'Добавить лот (машину, подарок)' : 'Добавить пакет'}</Button>
    {list.length ? <Group>{list.map((p) => <Row key={p.id} href={'#/admin/product/' + p.id + '?cat=' + id}
      icon={<span className="tile" style={{ background: 'var(--fill)' }}>{p.images[0] ? <img src={p.images[0]} alt="" style={{ objectFit: 'cover' }} /> : <Icon name="image" />}</span>}
      title={<>{p.title}{p.region ? <span className="t-foot"> · {p.region}</span> : null}</>}
      sub={p.calc ? `закупка ${tjs(p.calc.cost)} · прибыль ${tjs(p.calc.profit)}${p.stock !== null ? ` · остаток ${p.stock}` : ''} · продано ${p.sold}` : 'нет закупки'}
      trailing={<span style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
        {p.calc && <b className="num">{tjs(p.calc.price)}</b>}
        {p.problem ? <Status label={problems[p.problem]} tone={p.problem === 'cost_estimated' || p.problem === 'sold_out' ? 'warning' : 'danger'} /> : <Status label={p.active ? 'В продаже' : 'Скрыт'} tone={p.active ? 'success' : 'neutral'} />}
      </span>} />)}</Group> : <Empty icon="bag" title="Товаров нет" />}

    <Card>
      <div className="card-row"><span className="t-headline">Категория</span><Switch label="Активна" checked={cat.active} onChange={(v) => { const n = { ...cat, active: v }; setCat(n); void save(n); }} /></div>
      <Field label="Название" value={cat.title} onChange={(v) => set({ title: v })} />
      <Field label="Название (тоҷикӣ)" value={cat.title_tj} onChange={(v) => set({ title_tj: v })} />
      <Field label="Подзаголовок" value={cat.subtitle} onChange={(v) => set({ subtitle: v })} />
      <Field label="Описание" value={cat.description} onChange={(v) => set({ description: v })} />
      <Field label="Наценка по умолчанию, %" value={markup} onChange={(v) => setMarkup(v.replace(/[^\d.,]/g, ''))} inputMode="decimal" hint="Применяется ко всем товарам без своей цены" />
      <span className="t-caps">Что спрашивать у покупателя</span>
      <div className="chips">{inputTypes.map((x) => <button key={x.value} type="button" className="chip" aria-pressed={cat.input_type === x.value} onClick={() => set({ input_type: x.value })}>{x.label}</button>)}</div>
      {cat.input_type !== 'none' && <><Field label="Подпись поля" value={cat.input_label} onChange={(v) => set({ input_label: v })} />
        <Field label="Подсказка" value={cat.input_hint} onChange={(v) => set({ input_hint: v })} /></>}
      <span className="t-caps">Как выдаём</span>
      <Segmented<'manual' | 'code'> value={cat.delivery} onChange={(v) => set({ delivery: v })} options={[{ value: 'manual', label: 'Вручную' }, { value: 'code', label: 'Кодом' }]} />
      {cat.delivery === 'code' && <Field label="Ссылка активации (необязательно)" value={cat.redeem_url} onChange={(v) => set({ redeem_url: v.trim() })} placeholder="https://www.roblox.com/redeem" />}
      <span className="t-caps">Вид витрины</span>
      <Segmented<'packages' | 'listings'> value={cat.layout} onChange={(v) => set({ layout: v })} options={[{ value: 'packages', label: 'Пакеты' }, { value: 'listings', label: 'Лоты с фото' }]} />
      <span className="t-caps">Раздел каталога</span>
      <Segmented<Cat['area']> value={cat.area} onChange={(v) => set({ area: v })} options={[{ value: 'telegram', label: 'TG' }, { value: 'ai', label: 'ИИ' }, { value: 'games', label: 'Игры' }, { value: 'social', label: 'Соц' }, { value: 'services', label: 'Серв.' }]} />
      <button type="button" className="check-row" aria-pressed={cat.popular} onClick={() => set({ popular: !cat.popular })}>
        <span className="checkbox">{cat.popular && <Icon name="check" size={16} />}</span>
        <span className="t-sub">Показывать на главной в «Популярном»</span>
      </button>
      <Button variant="secondary" onClick={() => save()}>{t.save}</Button>
    </Card>
  </>;
}

/** Редактор товара: фото, описание, закупка, своя цена, скидка, остаток — с живым расчётом прибыли. */
export function AdminProduct({ id, categoryId }: { id: string; categoryId: string }) {
  const { toast, t } = useApp();
  const data = useQuery<Data>('/admin/catalog');
  const [p, setP] = useState<Prod | null>(null);
  const [costCur, setCostCur] = useState<'rub' | 'tjs'>('rub');
  const [f, setF] = useState({ cost: '', fixed: '', was: '', markup: '', units: '', stock: '' });
  const [calc, setCalc] = useState<Calc>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!data.data || p) return;
    const found = id === 'new' ? null : data.data.products.find((x) => x.id === Number(id));
    const cat = data.data.categories.find((c) => c.id === (found?.category_id ?? categoryId));
    const base: Prod = found ?? { id: 0, category_id: cat?.id ?? '', title: '', title_tj: '', description: '', description_tj: '', images: [], units: null, region: '',
      cost_kop: null, cost_dirams: null, markup_bps: null, price_fixed: null, compare_at: null, stock: cat?.layout === 'listings' ? 1 : null, sold: 0, active: false, position: 0 };
    setP(base);
    setCostCur(base.cost_dirams !== null ? 'tjs' : 'rub');
    setF({ cost: money(base.cost_dirams ?? base.cost_kop), fixed: money(base.price_fixed), was: money(base.compare_at), markup: base.markup_bps === null ? '' : String(base.markup_bps / 100),
      units: base.units ? String(base.units) : '', stock: base.stock === null ? '' : String(base.stock) });
  }, [data.data, id, categoryId, p]);

  const body = p && {
    ...p, cost_kop: costCur === 'rub' ? toInt(f.cost) : null, cost_dirams: costCur === 'tjs' ? toInt(f.cost) : null,
    price_fixed: toInt(f.fixed), compare_at: toInt(f.was), markup_bps: f.markup.trim() ? Math.round(Number(f.markup.replace(',', '.')) * 100) : null,
    units: f.units ? Number(f.units) || null : null, stock: f.stock === '' ? null : Number(f.stock),
  };
  const sig = JSON.stringify(body && [body.category_id, body.cost_kop, body.cost_dirams, body.price_fixed, body.markup_bps]);
  useEffect(() => {
    if (!body) return;
    const timer = setTimeout(() => { api<Calc>('/admin/products/preview', { body }).then(setCalc).catch(() => setCalc(null)); }, 250);
    return () => clearTimeout(timer);
  }, [sig]);  // eslint-disable-line react-hooks/exhaustive-deps

  if (data.error && !data.data) return <ErrorState error={data.error} retry={data.reload} />;
  if (!p || !body || !data.data) return <Skeleton height={400} />;
  const cat = data.data.categories.find((c) => c.id === p.category_id);
  const set = (patch: Partial<Prod>) => setP({ ...p, ...patch });
  const field = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: k === 'units' || k === 'stock' ? v.replace(/\D/g, '') : v.replace(/[^\d.,]/g, '') });

  async function upload(files: FileList | null) {
    if (!files) return;
    setBusy(true);
    try {
      const urls: string[] = [];
      for (const file of [...files].slice(0, 8 - p!.images.length)) urls.push((await api<{ url: string }>('/admin/media', { raw: file })).url);
      setP((cur) => cur && { ...cur, images: [...cur.images, ...urls] });
    } catch (error) { toast(errorText(t, error), 'error'); } finally { setBusy(false); }
  }
  async function save(active = body!.active) {
    try {
      const saved = await api<Data>(p!.id ? '/admin/products/' + p!.id : '/admin/products', { method: p!.id ? 'PUT' : 'POST', body: { ...body, active } });
      data.set(saved); invalidate('/shop'); toast(t.saved); go('admin/category/' + p!.category_id, true);
    } catch (error) {
      const code = (error as { code?: string }).code;
      toast(code === 'no_cost' ? 'Укажите закупку — без неё товар нельзя включить' : code === 'below_cost' ? 'Цена ниже закупки + комиссий + мин. прибыли' : errorText(t, error), 'error');
    }
  }
  async function archive() {
    try { data.set(await api<Data>(`/admin/products/${p!.id}/archive`, { body: {} })); invalidate('/shop'); go('admin/category/' + p!.category_id, true); } catch (error) { toast(errorText(t, error), 'error'); }
  }

  return <>
    <Card>
      <span className="t-caps">Фото (до 8, первое — обложка)</span>
      <div className="strip">{p.images.map((src, i) => <span key={src} className="app-icon" style={{ width: 84 }}>
        <img src={src} alt="" style={{ width: 84, height: 84 }} />
        <span style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
          {i > 0 && <button type="button" className="link-btn" onClick={() => set({ images: [src, ...p.images.filter((x) => x !== src)] })}>Обложка</button>}
          <button type="button" className="link-btn danger-text" onClick={() => set({ images: p.images.filter((x) => x !== src) })}>✕</button>
        </span></span>)}
        {p.images.length < 8 && <label className="app-icon" style={{ width: 84, position: 'relative' }}>
          <span className="tile" style={{ width: 84, height: 84, borderRadius: 18, background: 'var(--fill)', color: 'var(--accent)' }}>{busy ? <span className="spinner" /> : <Icon name="plus" />}</span>
          <input type="file" accept="image/*" multiple style={{ position: 'absolute', inset: 0, opacity: 0 }} onChange={(e) => void upload(e.target.files)} />
        </label>}
      </div>
      <Field label="Название" value={p.title} onChange={(v) => set({ title: v })} placeholder={cat?.layout === 'listings' ? 'BMW M5 F90 · тюнинг Stage 3' : '1000 голды'} />
      <Field label="Название (тоҷикӣ)" value={p.title_tj} onChange={(v) => set({ title_tj: v })} />
      <Field label="Раздел (необязательно)" value={p.section ?? ''} onChange={(v) => set({ section: v })} placeholder="Алмазы, Монеты, Машины…" hint="Товары с одинаковым разделом показываются вместе" />
      {cat?.layout === 'packages' && <div className="btn-row">
        <Field label="Количество" value={f.units} onChange={field('units')} inputMode="numeric" />
        <Field label="Регион" value={p.region} onChange={(v) => set({ region: v })} placeholder="Global" />
      </div>}
      <label className="field"><span className="t-caps">Описание (**жирный**, строки с «•»)</span>
        <textarea className="mini-input" style={{ height: 140, padding: 12, resize: 'vertical' }} value={p.description} onChange={(e) => set({ description: e.target.value })} /></label>
      <label className="field"><span className="t-caps">Описание (тоҷикӣ)</span>
        <textarea className="mini-input" style={{ height: 90, padding: 12, resize: 'vertical' }} value={p.description_tj} onChange={(e) => set({ description_tj: e.target.value })} /></label>
    </Card>

    <Card>
      <span className="t-headline">Цена и прибыль</span>
      <Segmented<'rub' | 'tjs'> value={costCur} onChange={setCostCur} options={[{ value: 'rub', label: 'Закупка в ₽' }, { value: 'tjs', label: 'Закупка в TJS' }]} />
      <Field label={costCur === 'rub' ? 'Закупка (Playerok и т.п.), ₽' : 'Закупка, TJS'} value={f.cost} onChange={field('cost')} inputMode="decimal"
        hint={p.cost_estimated ? '⚠️ Примерная закупка (цена TAJSEL ÷ 1,15). Впишите реальную — пометка исчезнет.' : undefined} />
      <div className="btn-row">
        <Field label="Своя цена, TJS" value={f.fixed} onChange={field('fixed')} inputMode="decimal" hint="Пусто = по наценке" />
        <Field label="Наценка, %" value={f.markup} onChange={field('markup')} inputMode="decimal" hint={`Пусто = ${(cat?.markup_bps ?? 0) / 100}%`} />
      </div>
      <Field label="Старая цена для скидки, TJS" value={f.was} onChange={field('was')} inputMode="decimal" hint="Покажем зачёркнутой и бейдж −%" />
      <Field label="Остаток" value={f.stock} onChange={field('stock')} inputMode="numeric" hint={cat?.layout === 'listings' ? 'Для машины или подарка обычно 1' : 'Пусто = без ограничений'} />
      {calc ? <div className="summary">
        <div className="line"><span className="muted">Закупка</span><span>{tjs(calc.cost)}</span></div>
        {calc.bankFee > 0 && <div className="line"><span className="muted">Комиссия банка</span><span>{tjs(calc.bankFee)}</span></div>}
        <div className="line"><span className="muted">Минимальная цена</span><span>{tjs(calc.floor)}</span></div>
        <div className="line total"><span>Цена в магазине</span><span>{tjs(calc.price)}</span></div>
        <div className="line"><span className="muted">Ваша прибыль</span><span style={{ color: 'var(--success)' }}>{tjs(calc.profit)}</span></div>
        {calc.fixedTooLow && <span className="t-foot danger-text">Своя цена ниже минимальной — включить не получится.</span>}
      </div> : <span className="t-foot">Укажите закупку — посчитаем цену и прибыль.</span>}
    </Card>

    <Group>
      <Row title="В продаже" sub={p.sold ? `Продано: ${num(p.sold)}` : undefined} trailing={<Switch label="В продаже" checked={p.active} onChange={(v) => set({ active: v })} />} />
    </Group>
    <Button onClick={() => save()}>{t.save}</Button>
    {p.id > 0 && <Button variant="danger" onClick={archive}>Удалить товар</Button>}
  </>;
}
