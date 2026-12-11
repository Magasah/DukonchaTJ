import express, { type NextFunction, type Request, type Response } from 'express';
import sharp from 'sharp';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { readSession, signSession, verifyInitData } from './auth.ts';
import { safe, type Notifier } from './notify.ts';
import { catalog, quote, validatePricing, type Kind } from './pricing.ts';
import {
  AppError, adjustBalance, appLink, attachReceipt, balance, cancelDraft, createOrder, createTopup, getPricing, history, methods,
  openTopup, orderFields, reviewTopup, savePricing, setOrderStatus, upsertUser, userOrders, userTopups,
} from './store.ts';
import {
  adminReply, adminTicket, adminTickets, allBanners, closeTicket, getApp, liveBanners, myTicket, saveApp, saveBanner, saveMedia,
  searchUsers, setBlocked, setNote, userMessage, userProfile, type AppSettings,
  addReview, adminReviews, moderateReview, pendingReview, publicReviews, skipReview,
} from './features.ts';

/** Версия правил. Подняли — все покупатели примут их заново перед следующей покупкой. */
export const TERMS_VERSION = 1;
import { getRateSettings, refreshRate, saveRateSettings } from './rates.ts';
import { adminCatalog, archiveProduct, previewPrice, saveCategory, saveProduct, shop, shopProduct } from './catalog.ts';

declare module 'express-serve-static-core' { interface Request { userId: string; isAdmin: boolean } }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
type Handler = (req: Request, res: Response) => Promise<unknown>;
const route = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next); };
const requestKey = (value: unknown) => { if (typeof value !== 'string' || !uuid.test(value)) throw new AppError(400, 'request_key'); return value; };
const param = (req: Request, name: string) => String(req.params[name] ?? '');

/** Простой лимит запросов на изменение: 40 в минуту на пользователя. */
function rateLimiter(limit = 40, windowMs = 60_000) {
  const hits = new Map<string, { n: number; until: number }>();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.until < now) hits.delete(k); }, windowMs).unref();
  return (key: string) => {
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || entry.until < now) { hits.set(key, { n: 1, until: now + windowMs }); return; }
    if (++entry.n > limit) throw new AppError(429, 'rate');
  };
}

/** Картинка от пользователя → нормализованный WebP. */
async function toWebp(body: unknown, width: number, height: number, quality = 82): Promise<Buffer> {
  if (!Buffer.isBuffer(body) || body.length < 100) throw new AppError(415, 'image');
  try {
    return await sharp(body, { limitInputPixels: 40_000_000 }).rotate()
      .resize({ width, height, fit: 'inside', withoutEnlargement: true }).webp({ quality }).toBuffer();
  } catch { throw new AppError(415, 'image'); }
}

export function createApp(db: Db, config: Config, notifier: Notifier, extra?: (app: express.Express) => void, botUsername: () => string = () => '') {
  const app = express();
  const limit = rateLimiter();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  // Настройки приложения читаются на каждый запрос — держим 3 секунды в памяти.
  let appCache: { value: AppSettings; until: number } | null = null;
  const appSettings = async () => {
    if (appCache && appCache.until > Date.now()) return appCache.value;
    const value = await getApp(db);
    appCache = { value, until: Date.now() + 3000 };
    return value;
  };

  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://t.me https://*.t.me https://telegram.org https://*.telegram.org; connect-src 'self'; frame-ancestors https://web.telegram.org https://*.telegram.org 'self'; base-uri 'none'; form-action 'none'",
    });
    next();
  });
  extra?.(app);   // вебхук бота подключается до JSON-парсера API

  /* ---------- публичное ---------- */
  app.get('/media/:id', route(async (req, res) => {
    if (!uuid.test(param(req, 'id'))) throw new AppError(404, 'missing');
    const row = (await db.query('SELECT mime, content FROM media WHERE id=$1', [param(req, 'id')])).rows[0];
    if (!row) throw new AppError(404, 'missing');
    res.set('Cache-Control', 'public, max-age=31536000, immutable').type(row.mime).send(row.content);
  }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Оформление и баннеры — до входа, чтобы первый экран рисовался сразу в нужном стиле.
  app.get('/api/config', route(async (_req, res) => {
    const s = await appSettings();
    res.json({ season: s.season, effects: s.effects, maintenance: s.maintenance, maintenanceText: s.maintenanceText, contacts: s.contacts, termsVersion: TERMS_VERSION, banners: await liveBanners(db, s.season) });
  }));

  /* ---------- вход ---------- */
  app.post('/api/auth', express.json({ limit: '16kb' }), route(async (req, res) => {
    let user = verifyInitData(req.body?.initData, config.botToken);
    if (!user && config.devUserId && !req.body?.initData && loopback.has(req.socket.remoteAddress ?? '')) {
      user = { id: config.devUserId, username: 'dev_user', firstName: 'Dev', lastName: '', photoUrl: '', languageCode: 'ru', isPremium: false };
    }
    if (!user) throw new AppError(401, 'auth');
    await upsertUser(db, user);
    res.json({ token: signSession(user.id, config.sessionSecret) });
  }));

  app.use('/api', (req, _res, next) => {
    const token = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
    const userId = readSession(token, config.sessionSecret);
    if (!userId) return next(new AppError(401, 'auth'));
    req.userId = userId;
    req.isAdmin = config.adminIds.has(userId) || (!config.production && userId === config.devUserId && config.adminIds.size === 0);
    if (req.method !== 'GET') { try { limit(userId); } catch (error) { return next(error); } }
    next();
  });

  // Режим обслуживания: покупатели только смотрят и пишут в поддержку, админ работает как обычно.
  app.use('/api', (req, _res, next) => {
    if (req.isAdmin || req.method === 'GET' || req.path.startsWith('/support') || req.path === '/me') return next();
    appSettings().then((s) => next(s.maintenance ? new AppError(503, 'maintenance') : undefined), next);
  });

  const imageBody = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'], limit: '10mb' });
  const jsonBody = express.json({ limit: '32kb' });
  app.use('/api', (req, res, next) => {
    const upload = req.method === 'POST' && (/^\/topups\/[^/]+\/receipt$/.test(req.path) || req.path === '/admin/media');
    (upload ? imageBody : jsonBody)(req, res, next);
  });

  /* ---------- покупатель ---------- */
  app.get('/api/me', route(async (req, res) => {
    const user = (await db.query('SELECT id, username, first_name, last_name, photo_url, lang, blocked, block_reason, terms_version FROM users WHERE id=$1', [req.userId])).rows[0];
    if (!user) throw new AppError(401, 'auth');
    const [bal, open, pricing, s, unread, review] = await Promise.all([
      balance(db, req.userId), openTopup(db, req.userId), getPricing(db), appSettings(),
      db.query("SELECT COALESCE(SUM(unread_user),0)::int AS n FROM support_tickets WHERE user_id=$1", [req.userId]), pendingReview(db, req.userId)]);
    res.json({ user, balance: bal, isAdmin: req.isAdmin, openTopup: open, support: pricing.support, supportUnread: unread.rows[0].n, botUsername: botUsername(),
      pendingReview: review, termsVersion: TERMS_VERSION, needsTerms: !req.isAdmin && user.terms_version < TERMS_VERSION,
      app: { season: s.season, effects: s.effects, maintenance: s.maintenance, maintenanceText: s.maintenanceText, supportGreeting: s.supportGreeting, contacts: s.contacts } });
  }));
  // Принятие правил: подтверждение 18+ и согласие с офертой.
  app.post('/api/me/terms', route(async (req, res) => {
    if (req.body?.version !== TERMS_VERSION || req.body?.adult !== true) throw new AppError(400, 'terms');
    await db.query('UPDATE users SET terms_version=$2, terms_accepted_at=now() WHERE id=$1', [req.userId, TERMS_VERSION]);
    res.json({ ok: true });
  }));
  const requireTerms = async (req: Request) => {
    if (req.isAdmin) return;
    const row = (await db.query('SELECT terms_version FROM users WHERE id=$1', [req.userId])).rows[0];
    if (!row || row.terms_version < TERMS_VERSION) throw new AppError(403, 'terms');
  };
  app.patch('/api/me', route(async (req, res) => {
    if (!['ru', 'tj'].includes(req.body?.lang)) throw new AppError(400, 'lang');
    await db.query('UPDATE users SET lang=$2 WHERE id=$1', [req.userId, req.body.lang]);
    res.json({ ok: true });
  }));

  app.get('/api/catalog', route(async (_req, res) => { res.json(catalog(await getPricing(db))); }));
  app.post('/api/quote', route(async (req, res) => {
    const pricing = await getPricing(db);
    const q = Number.isSafeInteger(req.body?.units) ? quote(pricing, req.body?.kind as Kind, req.body.units) : null;
    if (!q) throw new AppError(400, 'units');
    res.json({ price: q.price, version: q.version });
  }));
  app.get('/api/shop', route(async (_req, res) => { res.json(await shop(db)); }));
  app.get('/api/shop/products/:id', route(async (req, res) => { res.json(await shopProduct(db, Number(param(req, 'id')) || 0)); }));
  app.post('/api/banners/:id/click', route(async (req, res) => {
    await db.query('UPDATE banners SET clicks=clicks+1 WHERE id=$1', [Number(param(req, 'id')) || 0]);
    res.json({ ok: true });
  }));

  app.get('/api/orders', route(async (req, res) => { res.json(await userOrders(db, req.userId)); }));
  app.get('/api/orders/:id', route(async (req, res) => {
    const row = (await db.query(`SELECT ${orderFields} FROM orders WHERE id=$1 AND user_id=$2`, [Number(param(req, 'id')) || 0, req.userId])).rows[0];
    if (!row) throw new AppError(404, 'missing');
    res.json(row);
  }));
  app.post('/api/orders', route(async (req, res) => {
    await requireTerms(req);
    const { order, replay } = await createOrder(db, req.userId, { ...req.body, requestKey: requestKey(req.body?.requestKey) });
    if (!replay) safe(notifier.orderCreated(order.id));
    res.status(replay ? 200 : 201).json({ order, balance: await balance(db, req.userId) });
  }));

  const linkFor = async (t: { method_id: string; pay_amount: number }) => appLink((await methods(db, false)).find((m) => m.id === t.method_id)?.app_link ?? '', t.pay_amount);
  app.post('/api/orders/:id/review', route(async (req, res) => {
    const id = await addReview(db, req.userId, Number(param(req, 'id')) || 0, req.body?.rating, req.body?.text);
    safe(notifier.reviewCreated(id));
    res.json({ ok: true });
  }));
  app.post('/api/orders/:id/review/skip', route(async (req, res) => { await skipReview(db, req.userId, Number(param(req, 'id')) || 0); res.json({ ok: true }); }));
  app.get('/api/reviews', route(async (req, res) => {
    const category = typeof req.query.category === 'string' && /^[a-z0-9-]{2,32}$/.test(req.query.category) ? req.query.category : undefined;
    res.json(await publicReviews(db, category));
  }));

  app.get('/api/wallet', route(async (req, res) => {
    const [bal, list, open, topups, moves] = await Promise.all([
      balance(db, req.userId), methods(db), openTopup(db, req.userId), userTopups(db, req.userId), history(db, req.userId)]);
    res.json({
      balance: bal,
      methods: list.map(({ id, name, logo, note, status, fee_bps, min_amount, paused_text }) => ({ id, name, logo, note, status, fee_bps, min_amount, paused_text })),
      open: open && { ...open, app_link: await linkFor(open) }, topups, history: moves,
    });
  }));
  app.post('/api/topups', route(async (req, res) => {
    await requireTerms(req);
    const topup = await createTopup(db, req.userId, req.body?.amount, String(req.body?.methodId ?? ''), requestKey(req.body?.requestKey));
    res.status(201).json({ ...topup, app_link: await linkFor(topup) });
  }));
  app.post('/api/topups/:id/cancel', route(async (req, res) => {
    if (!uuid.test(param(req, 'id'))) throw new AppError(404, 'missing');
    await cancelDraft(db, req.userId, param(req, 'id'));
    res.json({ ok: true });
  }));
  app.post('/api/topups/:id/receipt', route(async (req, res) => {
    if (!uuid.test(param(req, 'id'))) throw new AppError(404, 'missing');
    const image = await toWebp(req.body, 1600, 2400);
    const before = await openTopup(db, req.userId);
    const topup = await attachReceipt(db, req.userId, param(req, 'id'), image);
    if (before?.status === 'draft') safe(notifier.topupSubmitted(topup!.id));
    res.json(topup);
  }));
  app.get('/api/topups/:id/receipt', route(async (req, res) => {
    if (!uuid.test(param(req, 'id'))) throw new AppError(404, 'missing');
    const row = (await db.query('SELECT user_id, receipt FROM topups WHERE id=$1', [param(req, 'id')])).rows[0];
    if (!row?.receipt || (row.user_id !== req.userId && !req.isAdmin)) throw new AppError(404, 'missing');
    res.set('Cache-Control', 'private, max-age=600').type('image/webp').send(row.receipt);
  }));

  /* ---------- поддержка ---------- */
  app.get('/api/support', route(async (req, res) => { res.json(await myTicket(db, req.userId)); }));
  app.post('/api/support/messages', route(async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const transcript = Array.isArray(req.body?.transcript) ? req.body.transcript : [];
    const result = await userMessage(db, req.userId, text, requestKey(req.body?.requestKey), transcript);
    if (result.notify) safe(notifier.supportMessage(result.ticketId, text));
    res.json(await myTicket(db, req.userId));
  }));
  app.post('/api/support/close', route(async (req, res) => {
    await closeTicket(db, Number(req.body?.ticketId) || 0, req.userId, false, req.userId);
    res.json(await myTicket(db, req.userId));
  }));

  /* ---------- админ ---------- */
  app.use('/api/admin', (req, _res, next) => next(req.isAdmin ? undefined : new AppError(403, 'forbidden')));

  app.get('/api/admin/overview', route(async (_req, res) => {
    const [topups, orders, stats] = await Promise.all([
      db.query(`SELECT t.id, t.amount, t.fee, t.pay_amount, t.method_name, t.status, t.reason, t.submitted_at, t.created_at, t.user_id, u.username, u.first_name
                FROM topups t JOIN users u ON u.id=t.user_id WHERE t.status IN ('pending','approved','rejected')
                ORDER BY (t.status='pending') DESC, COALESCE(t.submitted_at, t.created_at) DESC LIMIT 60`),
      db.query(`SELECT o.id, o.kind, o.units, o.recipient, o.title, o.price, o.cost, o.profit, o.status, o.cancel_reason, o.delivery, o.created_at, o.user_id, u.username, u.first_name,
                  c.icon, c.delivery AS delivery_mode, c.input_label
                FROM orders o JOIN users u ON u.id=o.user_id LEFT JOIN categories c ON c.id=o.category_id ORDER BY (o.status IN ('paid','processing')) DESC, o.id DESC LIMIT 80`),
      db.query(`SELECT
                  (SELECT COUNT(*)::int FROM users) AS users,
                  (SELECT COUNT(*)::int FROM users WHERE created_at > now() - interval '1 day') AS users_day,
                  (SELECT COALESCE(SUM(price),0)::int FROM orders WHERE status='done') AS revenue,
                  (SELECT COALESCE(SUM(profit),0)::int FROM orders WHERE status='done') AS profit,
                  (SELECT COALESCE(SUM(amount),0)::int FROM ledger) AS balances,
                  (SELECT COALESCE(SUM(price),0)::int FROM orders WHERE status='done' AND updated_at > now() - interval '1 day') AS revenue_day,
                  (SELECT COUNT(*)::int FROM topups WHERE status='pending') AS pending_topups,
                  (SELECT COUNT(*)::int FROM orders WHERE status IN ('paid','processing')) AS open_orders,
                  (SELECT COUNT(*)::int FROM support_tickets WHERE status='open' AND unread_admin > 0) AS unread_chats`),
    ]);
    res.json({ topups: topups.rows, orders: orders.rows, stats: stats.rows[0] });
  }));
  app.post('/api/admin/topups/:id/review', route(async (req, res) => {
    const { decision, reason } = req.body ?? {};
    if (!uuid.test(param(req, 'id')) || !['approved', 'rejected'].includes(decision)) throw new AppError(400, 'invalid');
    if (decision === 'rejected' && (typeof reason !== 'string' || !reason.trim())) throw new AppError(400, 'reason');
    const result = await reviewTopup(db, param(req, 'id'), req.userId, decision, typeof reason === 'string' ? reason.trim() : '');
    if (result.changed) safe(notifier.topupReviewed(param(req, 'id')));
    res.json(result);
  }));
  app.post('/api/admin/orders/:id/status', route(async (req, res) => {
    const { status, reason, delivery } = req.body ?? {};
    if (!['processing', 'done', 'cancelled'].includes(status)) throw new AppError(400, 'invalid');
    const result = await setOrderStatus(db, Number(param(req, 'id')) || 0, req.userId, status, typeof reason === 'string' ? reason.trim() : '',
      typeof delivery === 'string' ? delivery.trim() : '');
    if (result.changed) safe(notifier.orderUpdated(Number(param(req, 'id'))));
    res.json(result);
  }));

  app.get('/api/admin/pricing', route(async (_req, res) => {
    const p = await getPricing(db);
    const rows = (kind: Kind, units: number[]) => units.map((n) => quote(p, kind, n)!);
    res.json({ pricing: p, preview: {
      stars: rows('stars', p.stars.packages.map(([n]) => n)), premium: rows('premium', p.premium.packages.map(([n]) => n)),
      steam: rows('steam', [500, 1000, 5000].filter((n) => n >= p.steam.minRub && n <= p.steam.maxRub)),
    } });
  }));
  app.put('/api/admin/pricing', route(async (req, res) => {
    const clean = validatePricing(req.body);
    if (!clean) throw new AppError(400, 'invalid');
    res.json(await savePricing(db, clean, req.body.version));
  }));

  app.get('/api/admin/methods', route(async (_req, res) => { res.json(await methods(db, false)); }));
  app.put('/api/admin/methods/:id', route(async (req, res) => {
    const b = req.body ?? {};
    const text = (v: unknown, max: number) => typeof v === 'string' && v.trim().length <= max ? v.trim() : null;
    const name = text(b.name, 40), details = text(b.details, 40), recipient = text(b.recipient, 60), note = text(b.note, 200);
    const link = text(b.app_link, 500), pausedText = text(b.paused_text, 200);
    if (!/^[a-z0-9_-]{2,32}$/.test(param(req, 'id')) || !name || !details || recipient === null || note === null || link === null || pausedText === null ||
        !['active', 'paused', 'hidden'].includes(b.status) || !Number.isSafeInteger(b.position) ||
        !Number.isSafeInteger(b.fee_bps) || b.fee_bps < 0 || b.fee_bps > 2000 || !Number.isSafeInteger(b.min_amount) || b.min_amount < 100 || b.min_amount > 10_000_000)
      throw new AppError(400, 'invalid');
    if (link && !/^https:\/\/[^\s"'<>]+$/.test(link)) throw new AppError(400, 'link');
    const logo = typeof b.logo === 'string' && /^\/cards\/[\w.-]+\.(svg|png|webp)$/.test(b.logo) ? b.logo : '';
    await db.query(`INSERT INTO payment_methods (id, name, logo, details, recipient, app_link, note, status, position, fee_bps, min_amount, paused_text)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      ON CONFLICT (id) DO UPDATE SET name=$2, logo=$3, details=$4, recipient=$5, app_link=$6, note=$7, status=$8, position=$9, fee_bps=$10, min_amount=$11, paused_text=$12`,
      [param(req, 'id'), name, logo, details, recipient, link, note, b.status, b.position, b.fee_bps, b.min_amount, pausedText]);
    res.json(await methods(db, false));
  }));

  app.get('/api/admin/rate', route(async (_req, res) => { res.json({ ...(await getRateSettings(db)), rateMicro: (await getPricing(db)).rateMicro }); }));
  app.put('/api/admin/rate', route(async (req, res) => { await saveRateSettings(db, req.body); res.json({ ...(await getRateSettings(db)), rateMicro: (await getPricing(db)).rateMicro }); }));
  app.post('/api/admin/rate/refresh', route(async (_req, res) => {
    const result = await refreshRate(db, fetch, true);
    res.json({ ...(await getRateSettings(db)), rateMicro: (await getPricing(db)).rateMicro, error: result.error ?? null });
  }));
  app.get('/api/admin/catalog', route(async (_req, res) => { res.json(await adminCatalog(db)); }));
  app.put('/api/admin/categories/:id', route(async (req, res) => { res.json(await saveCategory(db, param(req, 'id'), req.body ?? {})); }));
  app.post('/api/admin/products/preview', route(async (req, res) => { res.json(await previewPrice(db, req.body ?? {})); }));
  app.post('/api/admin/products', route(async (req, res) => { res.json(await saveProduct(db, null, req.body ?? {})); }));
  app.put('/api/admin/products/:id', route(async (req, res) => { res.json(await saveProduct(db, Number(param(req, 'id')) || -1, req.body ?? {})); }));
  app.post('/api/admin/products/:id/archive', route(async (req, res) => { res.json(await archiveProduct(db, Number(param(req, 'id')) || 0)); }));

  app.get('/api/admin/reviews', route(async (_req, res) => { res.json(await adminReviews(db)); }));
  app.put('/api/admin/reviews/:id', route(async (req, res) => { res.json(await moderateReview(db, Number(param(req, 'id')) || 0, req.body ?? {})); }));
  app.get('/api/admin/app', route(async (_req, res) => { res.json(await getApp(db)); }));
  app.put('/api/admin/app', route(async (req, res) => { const value = await saveApp(db, req.body); appCache = null; res.json(value); }));

  app.get('/api/admin/banners', route(async (_req, res) => { res.json(await allBanners(db)); }));
  app.post('/api/admin/banners', route(async (req, res) => { res.json(await saveBanner(db, null, req.body ?? {})); }));
  app.put('/api/admin/banners/:id', route(async (req, res) => { res.json(await saveBanner(db, Number(param(req, 'id')) || -1, req.body ?? {})); }));
  app.post('/api/admin/media', route(async (req, res) => { res.json({ url: await saveMedia(db, await toWebp(req.body, 1600, 1600, 84), 'image/webp') }); }));

  app.get('/api/admin/users', route(async (req, res) => { res.json(await searchUsers(db, String(req.query.q ?? '').slice(0, 64))); }));
  app.get('/api/admin/users/:id', route(async (req, res) => { res.json(await userProfile(db, param(req, 'id'))); }));
  app.post('/api/admin/users/:id/block', route(async (req, res) => {
    if (typeof req.body?.blocked !== 'boolean') throw new AppError(400, 'invalid');
    if (config.adminIds.has(param(req, 'id'))) throw new AppError(400, 'admin');
    await setBlocked(db, param(req, 'id'), req.body.blocked, String(req.body.reason ?? ''));
    res.json(await userProfile(db, param(req, 'id')));
  }));
  app.post('/api/admin/users/:id/note', route(async (req, res) => {
    await setNote(db, param(req, 'id'), String(req.body?.note ?? ''));
    res.json({ ok: true });
  }));
  app.post('/api/admin/users/:id/adjust', route(async (req, res) => {
    const note = String(req.body?.note ?? '');
    const result = await adjustBalance(db, param(req, 'id'), req.userId, req.body?.amount, note, requestKey(req.body?.requestKey));
    if (!result.replay) safe(notifier.balanceAdjusted(param(req, 'id'), req.body.amount, note));
    res.json(await userProfile(db, param(req, 'id')));
  }));

  app.get('/api/admin/support', route(async (_req, res) => { res.json(await adminTickets(db)); }));
  app.get('/api/admin/support/:id', route(async (req, res) => { res.json(await adminTicket(db, Number(param(req, 'id')) || 0)); }));
  app.post('/api/admin/support/:id/reply', route(async (req, res) => {
    const text = String(req.body?.text ?? '');
    const userId = await adminReply(db, Number(param(req, 'id')) || 0, req.userId, text);
    safe(notifier.supportReply(userId, text.trim()));
    res.json(await adminTicket(db, Number(param(req, 'id'))));
  }));
  app.post('/api/admin/support/:id/close', route(async (req, res) => {
    await closeTicket(db, Number(param(req, 'id')) || 0, req.userId, true);
    res.json(await adminTicket(db, Number(param(req, 'id'))));
  }));

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'missing')));

  /* ---------- фронт ---------- */
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  if (existsSync(dist + 'index.html')) {
    app.use('/assets', express.static(dist + 'assets', { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(dist, { index: false, maxAge: '1d' }));
    // index.html читаем каждый раз (он маленький): после пересборки не нужен перезапуск.
    app.get(/^\/(?!api\/|media\/).*/, (_req, res) => { res.set('Cache-Control', 'no-cache').type('html').send(readFileSync(dist + 'index.html', 'utf8')); });
  }

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof AppError) return res.status(error.status).json({ error: error.code, ...error.extra });
    const e = error as { status?: number; type?: string; code?: string; message?: string };
    if (e.status === 413) return res.status(413).json({ error: 'too_large' });
    if (e.status && e.status >= 400 && e.status < 500) return res.status(e.status).json({ error: 'invalid' });
    if (e.code === 'P0001') return res.status(402).json({ error: 'balance' });
    if (e.code === '23505') return res.status(409).json({ error: 'conflict' });
    console.error('Request failed:', e.code ?? '', e.message);
    res.status(500).json({ error: 'server' });
  });
  return app;
}
