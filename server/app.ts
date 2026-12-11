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
  AppError, appLink, attachReceipt, balance, cancelDraft, createOrder, createTopup, getPricing, history, methods,
  openTopup, orderFields, reviewTopup, savePricing, setOrderStatus, upsertUser, userOrders, userTopups,
} from './store.ts';

declare module 'express-serve-static-core' { interface Request { userId: string; isAdmin: boolean } }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
type Handler = (req: Request, res: Response) => Promise<unknown>;
const route = (fn: Handler) => (req: Request, res: Response, next: NextFunction) => { fn(req, res).catch(next); };
const requestKey = (value: unknown) => { if (typeof value !== 'string' || !uuid.test(value)) throw new AppError(400, 'request_key'); return value; };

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

export function createApp(db: Db, config: Config, notifier: Notifier, extra?: (app: express.Express) => void) {
  const app = express();
  const limit = rateLimiter();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://t.me https://*.t.me https://telegram.org https://*.telegram.org; connect-src 'self'; frame-ancestors https://web.telegram.org https://*.telegram.org 'self'; base-uri 'none'; form-action 'none'",
    });
    next();
  });
  extra?.(app);   // вебхук бота подключается до JSON-парсера API

  /* ---------- вход ---------- */
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.post('/api/auth', express.json({ limit: '16kb' }), route(async (req, res) => {
    let user = verifyInitData(req.body?.initData, config.botToken);
    if (!user && config.devUserId && !req.body?.initData && loopback.has(req.socket.remoteAddress ?? '')) {
      user = { id: config.devUserId, username: 'dev_user', firstName: 'Dev', lastName: '', photoUrl: '', languageCode: 'ru' };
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

  /* ---------- покупатель ---------- */
  const receiptBody = express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'], limit: '10mb' });
  app.use('/api', (req, res, next) => (/^\/topups\/[^/]+\/receipt$/.test(req.path) && req.method === 'POST' ? receiptBody : express.json({ limit: '32kb' }))(req, res, next));

  app.get('/api/me', route(async (req, res) => {
    const user = (await db.query('SELECT id, username, first_name, last_name, photo_url, lang FROM users WHERE id=$1', [req.userId])).rows[0];
    if (!user) throw new AppError(401, 'auth');
    const [bal, open, pricing] = await Promise.all([balance(db, req.userId), openTopup(db, req.userId), getPricing(db)]);
    res.json({ user, balance: bal, isAdmin: req.isAdmin, openTopup: open, support: pricing.support });
  }));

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

  app.get('/api/orders', route(async (req, res) => { res.json(await userOrders(db, req.userId)); }));
  app.get('/api/orders/:id', route(async (req, res) => {
    const row = (await db.query(`SELECT ${orderFields} FROM orders WHERE id=$1 AND user_id=$2`, [Number(req.params.id) || 0, req.userId])).rows[0];
    if (!row) throw new AppError(404, 'missing');
    res.json(row);
  }));
  app.post('/api/orders', route(async (req, res) => {
    const { order, replay } = await createOrder(db, req.userId, { ...req.body, requestKey: requestKey(req.body?.requestKey) });
    if (!replay) safe(notifier.orderCreated(order.id));
    res.status(replay ? 200 : 201).json({ order, balance: await balance(db, req.userId) });
  }));

  app.get('/api/wallet', route(async (req, res) => {
    const [bal, list, open, topups, moves] = await Promise.all([
      balance(db, req.userId), methods(db), openTopup(db, req.userId), userTopups(db, req.userId), history(db, req.userId)]);
    const withLink = (t: { method_id: string; amount: number } | null) => t && { ...t, app_link: appLink(list.find((m) => m.id === t.method_id)?.app_link ?? '', t.amount) };
    res.json({
      balance: bal,
      methods: list.map(({ id, name, logo, note }) => ({ id, name, logo, note })),
      open: withLink(open), topups, history: moves,
    });
  }));
  app.post('/api/topups', route(async (req, res) => {
    const topup = await createTopup(db, req.userId, req.body?.amount, String(req.body?.methodId ?? ''), requestKey(req.body?.requestKey));
    const method = (await methods(db)).find((m) => m.id === topup.method_id);
    res.status(201).json({ ...topup, app_link: appLink(method?.app_link ?? '', topup.amount) });
  }));
  app.post('/api/topups/:id/cancel', route(async (req, res) => {
    if (!uuid.test(String(req.params.id))) throw new AppError(404, 'missing');
    await cancelDraft(db, req.userId, String(req.params.id));
    res.json({ ok: true });
  }));
  app.post('/api/topups/:id/receipt', route(async (req, res) => {
    if (!uuid.test(String(req.params.id))) throw new AppError(404, 'missing');
    if (!Buffer.isBuffer(req.body) || req.body.length < 100) throw new AppError(415, 'image');
    let image: Buffer;
    try {
      image = await sharp(req.body, { limitInputPixels: 40_000_000 }).rotate()
        .resize({ width: 1600, height: 2400, fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
    } catch { throw new AppError(415, 'image'); }
    const before = await openTopup(db, req.userId);
    const topup = await attachReceipt(db, req.userId, String(req.params.id), image);
    if (before?.status === 'draft') safe(notifier.topupSubmitted(topup!.id));
    res.json(topup);
  }));
  app.get('/api/topups/:id/receipt', route(async (req, res) => {
    if (!uuid.test(String(req.params.id))) throw new AppError(404, 'missing');
    const row = (await db.query('SELECT user_id, receipt FROM topups WHERE id=$1', [req.params.id])).rows[0];
    if (!row?.receipt || (row.user_id !== req.userId && !req.isAdmin)) throw new AppError(404, 'missing');
    res.set('Cache-Control', 'private, max-age=600').type('image/webp').send(row.receipt);
  }));

  /* ---------- админ ---------- */
  app.use('/api/admin', (req, _res, next) => next(req.isAdmin ? undefined : new AppError(403, 'forbidden')));

  app.get('/api/admin/overview', route(async (_req, res) => {
    const [topups, orders, stats] = await Promise.all([
      db.query(`SELECT t.id, t.amount, t.method_name, t.status, t.reason, t.submitted_at, t.created_at, t.user_id, u.username, u.first_name
                FROM topups t JOIN users u ON u.id=t.user_id WHERE t.status IN ('pending','approved','rejected')
                ORDER BY (t.status='pending') DESC, COALESCE(t.submitted_at, t.created_at) DESC LIMIT 60`),
      db.query(`SELECT o.id, o.kind, o.units, o.recipient, o.title, o.price, o.cost, o.profit, o.status, o.cancel_reason, o.created_at, o.user_id, u.username, u.first_name
                FROM orders o JOIN users u ON u.id=o.user_id ORDER BY (o.status IN ('paid','processing')) DESC, o.id DESC LIMIT 80`),
      db.query(`SELECT
                  (SELECT COUNT(*)::int FROM users) AS users,
                  (SELECT COALESCE(SUM(price),0)::int FROM orders WHERE status='done') AS revenue,
                  (SELECT COALESCE(SUM(profit),0)::int FROM orders WHERE status='done') AS profit,
                  (SELECT COALESCE(SUM(amount),0)::int FROM ledger) AS balances,
                  (SELECT COALESCE(SUM(price),0)::int FROM orders WHERE status='done' AND updated_at > now() - interval '1 day') AS revenue_day`),
    ]);
    res.json({ topups: topups.rows, orders: orders.rows, stats: stats.rows[0] });
  }));
  app.post('/api/admin/topups/:id/review', route(async (req, res) => {
    const { decision, reason } = req.body ?? {};
    if (!uuid.test(String(req.params.id)) || !['approved', 'rejected'].includes(decision)) throw new AppError(400, 'invalid');
    if (decision === 'rejected' && (typeof reason !== 'string' || !reason.trim())) throw new AppError(400, 'reason');
    const result = await reviewTopup(db, String(req.params.id), req.userId, decision, typeof reason === 'string' ? reason.trim() : '');
    if (result.changed) safe(notifier.topupReviewed(String(req.params.id)));
    res.json(result);
  }));
  app.post('/api/admin/orders/:id/status', route(async (req, res) => {
    const { status, reason } = req.body ?? {};
    if (!['processing', 'done', 'cancelled'].includes(status)) throw new AppError(400, 'invalid');
    const result = await setOrderStatus(db, Number(req.params.id) || 0, req.userId, status, typeof reason === 'string' ? reason.trim() : '');
    if (result.changed) safe(notifier.orderUpdated(Number(req.params.id)));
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
    const name = text(b.name, 40), details = text(b.details, 40), recipient = text(b.recipient, 60), note = text(b.note, 200), link = text(b.app_link, 500);
    if (!/^[a-z0-9_-]{2,32}$/.test(String(req.params.id)) || !name || !details || recipient === null || note === null || link === null ||
        typeof b.enabled !== 'boolean' || !Number.isSafeInteger(b.position)) throw new AppError(400, 'invalid');
    if (link && !/^https:\/\/[^\s"'<>]+$/.test(link)) throw new AppError(400, 'link');
    const logo = typeof b.logo === 'string' && /^\/cards\/[\w.-]+\.(svg|png|webp)$/.test(b.logo) ? b.logo : '';
    await db.query(`INSERT INTO payment_methods (id, name, logo, details, recipient, app_link, note, enabled, position) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT (id) DO UPDATE SET name=$2, logo=$3, details=$4, recipient=$5, app_link=$6, note=$7, enabled=$8, position=$9`,
      [req.params.id, name, logo, details, recipient, link, note, b.enabled, b.position]);
    res.json(await methods(db, false));
  }));

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'missing')));

  /* ---------- фронт ---------- */
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  if (existsSync(dist + 'index.html')) {
    const html = readFileSync(dist + 'index.html', 'utf8');
    app.use('/assets', express.static(dist + 'assets', { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(dist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => { res.set('Cache-Control', 'no-cache').type('html').send(html); });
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

