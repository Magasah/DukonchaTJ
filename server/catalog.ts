/** Каталог: категории и товары. Цены считает pricing.productPrice, деньги — store.createOrder. */
import type { Db, Tx } from './db.ts';
import { productPrice, type Pricing } from './pricing.ts';
import { AppError, getPricing } from './store.ts';

export type InputType = 'tg_username' | 'game_id' | 'tiktok' | 'steam_login' | 'install_id' | 'none' | 'tg_login' | 'tiktok_login' | 'email';
/** Товары «через вход»: продавец входит в аккаунт покупателя. */
export const areas = ['telegram', 'games', 'ai', 'social', 'services'] as const;
export type Area = typeof areas[number];
export const loginTypes: InputType[] = ['tg_login', 'tiktok_login'];
export type Category = {
  id: string; title: string; title_tj: string; subtitle: string; subtitle_tj: string; description: string; icon: string;
  layout: 'packages' | 'listings'; input_type: InputType; input_label: string; input_hint: string;
  delivery: 'manual' | 'code'; redeem_url: string; markup_bps: number; position: number; active: boolean; area: Area; popular: boolean;
};
export type Product = {
  id: number; category_id: string; title: string; title_tj: string; description: string; description_tj: string; images: string[];
  units: number | null; region: string; cost_kop: number | null; cost_dirams: number | null; markup_bps: number | null;
  price_fixed: number | null; compare_at: number | null; stock: number | null; sold: number; active: boolean; archived: boolean; position: number; cost_estimated: boolean; section: string;
};

/** Проверка ввода покупателя по типу поля. Регулярки свои, админ их не задаёт (без ReDoS). */
export function cleanInput(type: InputType, raw: unknown): string | null {
  if (type === 'none') return '';
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/^@/, '').replace(/^https?:\/\/(t\.me|www\.tiktok\.com\/@?)\//i, '');
  if (type === 'game_id') return /^\d{5,14}$/.test(v) ? v : null;
  if (type === 'tg_username') return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(v) ? v : null;
  if (type === 'tiktok') return /^[A-Za-z0-9_.]{2,24}$/.test(v) ? v : null;
  if (type === 'steam_login') return /^[A-Za-z0-9_.-]{2,64}$/.test(v) ? v : null;
  // Почта аккаунта (подписки ИИ): обычный адрес, без пробелов; храним в нижнем регистре.
  if (type === 'email') { const t = raw.trim().toLowerCase(); return t.length <= 254 && /^[a-z0-9._%+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.[a-z]{2,24}$/.test(t) ? t : null; }
  if (type === 'install_id') return /^[0-9a-fA-F]{32}$/.test(v) ? v.toLowerCase() : null;
  // Вход в Telegram — по номеру телефона: +992 900 12 34 56 → +992900123456 (8–15 цифр, любая страна).
  if (type === 'tg_login') { const d = raw.replace(/[\s()-]/g, ''); return /^\+?\d{8,15}$/.test(d) ? '+' + d.replace(/^\+/, '') : null; }
  // Вход в TikTok — почта, телефон или username.
  if (type === 'tiktok_login') {
    const t = raw.trim();
    if (/^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(t)) return t.toLowerCase();
    if (/^\+?[\d\s()-]{8,20}$/.test(t)) { const d = t.replace(/[\s()-]/g, ''); return /^\+?\d{8,15}$/.test(d) ? '+' + d.replace(/^\+/, '') : null; }
    // username TikTok: 2–24 символа, не из одного повторяющегося символа («aaaa», «1111» — явно не логин)
    const u = t.replace(/^@/, '');
    return /^[A-Za-z0-9_.]{2,24}$/.test(u) && !/^(.)\1+$/.test(u) ? u : null;
  }
  return null;
}

/** Пароль для входа: TikTok — обязателен, Telegram — облачный пароль, только если включён. */
export function cleanSecret(type: InputType, raw: unknown): string | null {
  if (!loginTypes.includes(type)) return '';
  const v = typeof raw === 'string' ? raw : '';
  if (v.length > 128 || /[\u0000-\u001f]/.test(v)) return null;
  // TikTok требует пароль от 8 символов; берём от 6, чтобы не отсечь старые аккаунты. Один повторяющийся символ — точно не пароль.
  if (type === 'tiktok_login') return v.length >= 6 && !/^(.)\1+$/.test(v) ? v : null;
  return v;   // tg_login: пусто — облачного пароля нет
}

const priced = (pricing: Pricing, cat: Category, p: Product) => productPrice(pricing, p, cat.markup_bps);
const sellable = (p: Product) => p.active && !p.archived && (p.stock === null || p.stock > 0);

/** Витрина: только активные товары с закупкой; себестоимость наружу не отдаём. */
export async function shop(db: Db) {
  const pricing = await getPricing(db);
  const cats = (await db.query<Category>('SELECT * FROM categories WHERE active ORDER BY position, id')).rows;
  const products = (await db.query<Product>('SELECT * FROM products WHERE active AND NOT archived ORDER BY position, id')).rows;
  const byId = new Map(cats.map((c) => [c.id, c]));
  const items = products.flatMap((p) => {
    const cat = byId.get(p.category_id);
    const price = cat && sellable(p) ? priced(pricing, cat, p) : null;
    if (!cat || !price) return [];
    return [{
      id: p.id, category_id: p.category_id, section: p.section, title: p.title, title_tj: p.title_tj, image: p.images[0] ?? '', units: p.units, region: p.region,
      price: price.price, compare_at: p.compare_at && p.compare_at > price.price ? p.compare_at : null, stock: p.stock,
    }];
  });
  const withItems = new Set(items.map((i) => i.category_id));
  return {
    categories: cats.filter((c) => withItems.has(c.id)).map(({ markup_bps: _m, ...c }) => c),
    products: items,
  };
}

export async function shopProduct(db: Db, id: number) {
  const pricing = await getPricing(db);
  const row = (await db.query<Product & { cat: Category }>(
    `SELECT p.*, row_to_json(c.*) AS cat FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=$1 AND p.active AND NOT p.archived AND c.active`, [id])).rows[0];
  const price = row && sellable(row) ? priced(pricing, row.cat, row) : null;
  if (!row || !price) throw new AppError(404, 'missing');
  const { markup_bps: _m, ...cat } = row.cat;
  return {
    id: row.id, category: cat, title: row.title, title_tj: row.title_tj, description: row.description, description_tj: row.description_tj,
    images: row.images, units: row.units, region: row.region, stock: row.stock,
    price: price.price, compare_at: row.compare_at && row.compare_at > price.price ? row.compare_at : null,
  };
}

/** Цена и прибыль товара для витрины (сколько танга можно списать). */
export async function productQuote(db: Db, id: number) {
  const pricing = await getPricing(db);
  const row = (await db.query<Product & { cat: Category }>(
    `SELECT p.*, row_to_json(c.*) AS cat FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=$1 AND p.active AND NOT p.archived AND c.active`, [id])).rows[0];
  const price = row && sellable(row) ? priced(pricing, row.cat, row) : null;
  if (!price) throw new AppError(404, 'missing');
  return { price: price.price, profit: price.profit };
}

/** Для заказа: товар + категория + цена, строка товара заблокирована (остаток). */
export async function lockProductForOrder(client: Tx, id: number) {
  const row = (await client.query<Product & { cat: Category }>(
    `SELECT p.*, row_to_json(c.*) AS cat FROM products p JOIN categories c ON c.id=p.category_id WHERE p.id=$1 FOR UPDATE OF p`, [id])).rows[0];
  if (!row || !row.cat.active || !sellable(row)) throw new AppError(409, 'unavailable');
  const price = priced(await getPricing(client), row.cat, row);
  if (!price) throw new AppError(409, 'unavailable');
  return { product: row, category: row.cat, price };
}

/* ---------- админ ---------- */
export async function adminCatalog(db: Db) {
  const pricing = await getPricing(db);
  const cats = (await db.query<Category>('SELECT * FROM categories ORDER BY position, id')).rows;
  const products = (await db.query<Product>('SELECT * FROM products WHERE NOT archived ORDER BY category_id, position, id')).rows;
  const byId = new Map(cats.map((c) => [c.id, c]));
  return {
    categories: cats,
    products: products.map((p) => {
      const price = priced(pricing, byId.get(p.category_id)!, p);
      const problem = !price ? 'no_cost' : price.fixedTooLow ? 'fixed_too_low' : p.stock === 0 ? 'sold_out' : p.cost_estimated ? 'cost_estimated' : '';
      return { ...p, calc: price, problem };
    }),
  };
}

const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max ? v.trim() : null;
const optInt = (v: unknown, min: number, max: number) => v === null || v === undefined || v === '' ? null : Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max ? v as number : undefined;
const imagePath = /^\/(catalog|media|banners|seasonal)\/[\w./-]+$/;

export async function saveCategory(db: Db, id: string, b: Record<string, unknown>) {
  const fields = {
    title: text(b.title, 60), title_tj: text(b.title_tj, 60), subtitle: text(b.subtitle, 60), subtitle_tj: text(b.subtitle_tj, 60),
    description: text(b.description, 500), icon: text(b.icon, 200), input_label: text(b.input_label, 60), input_hint: text(b.input_hint, 200),
    redeem_url: text(b.redeem_url, 200),
  };
  if (!/^[a-z0-9-]{2,32}$/.test(id) || Object.values(fields).some((v) => v === null) || !fields.title ||
      !['packages', 'listings'].includes(String(b.layout)) || !['tg_username', 'game_id', 'tiktok', 'steam_login', 'install_id', 'none', 'tg_login', 'tiktok_login', 'email'].includes(String(b.input_type)) ||
      !['manual', 'code'].includes(String(b.delivery)) || optInt(b.markup_bps, 0, 50_000) == null || !Number.isSafeInteger(b.position) || typeof b.active !== 'boolean')
    throw new AppError(400, 'invalid');
  const area = b.area === undefined ? 'games' : b.area, popular = b.popular === undefined ? false : b.popular;
  if (!areas.includes(area as Area) || typeof popular !== 'boolean') throw new AppError(400, 'invalid');
  if (fields.icon && !imagePath.test(fields.icon!)) throw new AppError(400, 'image');
  if (fields.redeem_url && !/^https:\/\/[^\s"'<>]+$/.test(fields.redeem_url!)) throw new AppError(400, 'link');
  await db.query(
    `INSERT INTO categories (id, title, title_tj, subtitle, subtitle_tj, description, icon, layout, input_type, input_label, input_hint, delivery, redeem_url, markup_bps, position, active, area, popular)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT (id) DO UPDATE SET title=$2, title_tj=$3, subtitle=$4, subtitle_tj=$5, description=$6, icon=$7, layout=$8, input_type=$9, input_label=$10,
       input_hint=$11, delivery=$12, redeem_url=$13, markup_bps=$14, position=$15, active=$16, area=$17, popular=$18`,
    [id, fields.title, fields.title_tj, fields.subtitle, fields.subtitle_tj, fields.description, fields.icon, b.layout, b.input_type, fields.input_label,
      fields.input_hint, b.delivery, fields.redeem_url, b.markup_bps, b.position, b.active, area, popular]);
  return adminCatalog(db);
}

/** Создать/изменить товар. Активировать без закупки или с ценой ниже минимальной нельзя — защита от продажи в минус. */
export async function saveProduct(db: Db, id: number | null, b: Record<string, unknown>) {
  const title = text(b.title, 120), title_tj = text(b.title_tj, 120), description = text(b.description, 4000), description_tj = text(b.description_tj, 4000);
  const region = text(b.region, 40), section = text(b.section ?? '', 40);
  const images = Array.isArray(b.images) && b.images.length <= 8 && b.images.every((i) => typeof i === 'string' && imagePath.test(i)) ? b.images as string[] : null;
  const nums = {
    units: optInt(b.units, 1, 100_000_000), cost_kop: optInt(b.cost_kop, 1, 1_000_000_000), cost_dirams: optInt(b.cost_dirams, 1, 1_000_000_000),
    markup_bps: optInt(b.markup_bps, 0, 50_000), price_fixed: optInt(b.price_fixed, 1, 1_000_000_000), compare_at: optInt(b.compare_at, 1, 1_000_000_000),
    stock: optInt(b.stock, 0, 1_000_000),
  };
  if (!title || title_tj === null || description === null || description_tj === null || region === null || section === null || !images ||
      Object.values(nums).some((v) => v === undefined) || typeof b.active !== 'boolean' || !Number.isSafeInteger(b.position) || typeof b.category_id !== 'string')
    throw new AppError(400, 'invalid');
  if (nums.cost_kop !== null && nums.cost_dirams !== null) throw new AppError(400, 'cost');
  const cat = (await db.query<Category>('SELECT * FROM categories WHERE id=$1', [b.category_id])).rows[0];
  if (!cat) throw new AppError(400, 'category');
  if (b.active) {
    const price = productPrice(await getPricing(db), { ...nums } as never, cat.markup_bps);
    if (!price) throw new AppError(400, 'no_cost');
    if (price.fixedTooLow) throw new AppError(400, 'below_cost', { floor: price.floor });
  }
  const values = [b.category_id, title, title_tj || title, description, description_tj, JSON.stringify(images), nums.units, region,
    nums.cost_kop, nums.cost_dirams, nums.markup_bps, nums.price_fixed, nums.compare_at, nums.stock, b.active, b.position, section];
  if (id) {
    const { rowCount } = await db.query(
      `UPDATE products SET cost_estimated = cost_estimated AND cost_kop IS NOT DISTINCT FROM $10 AND cost_dirams IS NOT DISTINCT FROM $11,
         category_id=$2, title=$3, title_tj=$4, description=$5, description_tj=$6, images=$7, units=$8, region=$9, cost_kop=$10, cost_dirams=$11,
         markup_bps=$12, price_fixed=$13, compare_at=$14, stock=$15, active=$16, position=$17, section=$18, updated_at=now() WHERE id=$1 AND NOT archived`, [id, ...values]);
    if (!rowCount) throw new AppError(404, 'missing');
  } else {
    await db.query(
      `INSERT INTO products (category_id, title, title_tj, description, description_tj, images, units, region, cost_kop, cost_dirams, markup_bps, price_fixed, compare_at, stock, active, position, section)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`, values);
  }
  return adminCatalog(db);
}

/** Удаление = архив: старые заказы продолжают ссылаться на товар. */
export async function archiveProduct(db: Db, id: number) {
  await db.query('UPDATE products SET archived=true, active=false, updated_at=now() WHERE id=$1', [id]);
  return adminCatalog(db);
}

/** Предпросмотр цены в редакторе (до сохранения). */
export async function previewPrice(db: Db, b: Record<string, unknown>) {
  const cat = (await db.query<Category>('SELECT * FROM categories WHERE id=$1', [b.category_id])).rows[0];
  if (!cat) throw new AppError(400, 'category');
  const n = (v: unknown) => Number.isSafeInteger(v) && (v as number) > 0 ? v as number : null;
  return productPrice(await getPricing(db), { cost_kop: n(b.cost_kop), cost_dirams: n(b.cost_dirams), markup_bps: Number.isSafeInteger(b.markup_bps) ? b.markup_bps as number : null, price_fixed: n(b.price_fixed) }, cat.markup_bps);
}
