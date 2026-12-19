import { getAutoSettings, saveAutoSettings, type AutoDelivery } from './autodeliver.ts';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Config } from './config.ts';
import type { Db } from './db.ts';
import { readSession, signSession, verifyInitData } from './auth.ts';
import { base32, checkTotp, cleanImage, decrypt, encrypt, limiter, readAdminProof, signAdminProof, totpUri } from './security.ts';
import { randomBytes } from 'node:crypto';
import type { Membership } from './membership.ts';
import { initSecretBox } from './secretbox.ts';
import {
  adjustCoins, adminGiveaways, adminTasks, cancelGiveaway, checkin, claimTask, coinBalance, coinStats, coinsOverview, createGiveaway, drawGiveaway,
  getCoinSettings, getGiveaway, joinGiveaway, leaderboard, listGiveaways, batteryCharges, reviewReward, saveCoinSettings, saveTask, setReferrer,
} from './coins.ts';
import { loadShedder, lruCache, semaphore } from './guard.ts';
import { audienceSize, createBroadcast, listBroadcasts, stopBroadcast, validate as validateBroadcast } from './broadcast.ts';
import { safe, type Notifier } from './notify.ts';
import { catalog, quote, validatePricing, type Kind } from './pricing.ts';
import {
  AppError, adjustBalance, requestLoginCode, requestOrderFix, submitOrderFix, markOrderReady, revealLogin, submitLoginCode, appLink, attachReceipt, balance, cancelDraft, createOrder, createTopup, getPricing, history, methods,
  openTopup, orderFields, reviewTopup, savePricing, setOrderStatus, upsertUser, userOrders, userTopups,
} from './store.ts';
import {
  adminReply, adminTicket, adminTickets, allBanners, closeTicket, getApp, liveBanners, myTicket, saveApp, saveBanner, saveMedia,
  searchUsers, setBlocked, setNote, supportPhoto, userMessage, adminMessageUser, getQuickReplies, saveQuickReplies, userProfile, type AppSettings,
  addReview, adminReviews, moderateReview, pendingReview, publicReviews, skipReview,
} from './features.ts';

/** Версия правил. Подняли — все покупатели примут их заново перед следующей покупкой. */
export const TERMS_VERSION = 1;
import { getRateSettings, refreshRate, saveRateSettings } from './rates.ts';
import { getRetention, purgeOld, saveRetention, storageStats } from './retention.ts';
import { adminCatalog, archiveProduct, previewPrice, saveCategory, saveProduct, shop, shopProduct } from './catalog.ts';

declare module 'express-serve-static-core' { interface Request { userId: string; isAdmin: boolean } }

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const loopback = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
type Handler = (req: Request, res: Response) => Promise<unknown>;
/** Асинхронный обработчик. middleware=true — после успеха передаёт запрос дальше. */
const route = (fn: Handler, middleware = false) => (req: Request, res: Response, next: NextFunction) => { fn(req, res).then(() => { if (middleware) next(); }, next); };
const requestKey = (value: unknown) => { if (typeof value !== 'string' || !uuid.test(value)) throw new AppError(400, 'request_key'); return value; };
const param = (req: Request, name: string) => String(req.params[name] ?? '');
/** Строгий разбор id из адреса: мусор («1.5», «abc», 10^20) — сразу 404, до базы не доходит. */
const intId = (req: Request) => { const v = param(req, 'id'); if (!/^[1-9]\d{0,9}$/.test(v) || Number(v) > 2_147_483_647) throw new AppError(404, 'missing'); return Number(v); };
const userIdParam = (req: Request) => { const v = param(req, 'id'); if (!/^[1-9]\d{0,14}$/.test(v)) throw new AppError(404, 'missing'); return v; };
const uuidId = (req: Request) => { const v = param(req, 'id'); if (!uuid.test(v)) throw new AppError(404, 'missing'); return v; };

/** Картинка от админа (баннеры, товары) → WebP. Та же строгая проверка, что и у чеков. */
const toWebp = async (body: unknown, w: number, h: number, q = 82) => (await cleanImage(body, w, h, q)).webp;   // админ: без очереди

/** Что из тела запроса записать в журнал админа: без картинок и длинных текстов. */
function summarize(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Buffer.isBuffer(body)) return Buffer.isBuffer(body) ? { bytes: body.length } : {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(body as Record<string, unknown>).slice(0, 20)) {
    if (/code|secret|token|password/i.test(k)) continue;
    out[k] = typeof v === 'string' ? v.slice(0, 200) : typeof v === 'number' || typeof v === 'boolean' || v === null ? v : '[…]';
  }
  return out;
}

export type AppOptions = {
  /** Подключить вебхук бота до JSON-парсера API. */
  mount?: (app: express.Express) => void;
  botUsername?: () => string;
  /** Проверка подписки на канал (нужен бот). Нет — подписка не требуется. */
  membership?: Membership;
  /** Аватарка пользователя через бота (getUserProfilePhotos). */
  avatar?: (userId: string) => Promise<Buffer | null>;
  /** Автовыдача Stars/Premium через Fragment (есть, только если заданы ключи). */
  auto?: AutoDelivery | null;
};

export function createApp(db: Db, config: Config, notifier: Notifier, options: AppOptions = {}) {
  const { mount: extra, botUsername = () => '', membership, avatar, auto = null } = options;
  initSecretBox(config.sessionSecret);
  const app = express();
  const k = config.rateLimitScale;
  const perUser = limiter(40 * k, 60_000);          // изменения от одного пользователя
  // У мобильных операторов много абонентов за одним IP (CGNAT), поэтому лимиты по IP щедрые, а строгие — по пользователю.
  const perIp = limiter(600 * k, 60_000);           // запросы БЕЗ входа с одного IP (флуд по публичным адресам)
  const perUserAll = limiter(300 * k, 60_000);      // любые запросы одного аккаунта (вход есть только через подпись Telegram)
  const authIp = limiter(120 * k, 60_000);          // вход с одного IP (перебор)
  const uploads = limiter(12 * k, 10 * 60_000);     // загрузки картинок
  const otpTries = limiter(5, 10 * 60_000, 'otp_rate');  // перебор кода 2FA
  const subChecks = limiter(12 * k, 60_000);        // кнопка «Проверить подписку»
  const supportMsgs = limiter(12 * k, 60_000);      // сообщения в поддержку (каждое — уведомление админу)
  const shedder = loadShedder(300 * Math.min(k, 10), 250);
  const imageQueue = semaphore(2, 8);          // картинки — тяжёлая работа процессора: 2 одновременно, 8 в очереди
  const mediaCache = lruCache<{ mime: string; content: Buffer }>(300, 40 * 1024 * 1024, (m) => m.content.length);
  let configCache: { body: unknown; until: number } | null = null;
  /** Админ подтвердил 2FA в этой сессии (или 2FA ещё не требуется — только локальная разработка). */
  const adminVerified = async (req: Request) => {
    const row = (await db.query('SELECT secret, enabled FROM admin_2fa WHERE user_id=$1', [req.userId])).rows[0] as { secret: Buffer; enabled: boolean } | undefined;
    if (row?.enabled) return readAdminProof(req.get('x-admin-proof'), req.userId, row.secret, config.sessionSecret);
    return config.admin2fa !== 'required';
  };
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);    // настоящий IP — только от своего прокси (Caddy на VPS или прокси Railway), подделать нельзя
  app.set('query parser', 'simple');            // без вложенных объектов в ?query — нечем «загрязнить» прототип
  const ip = (req: Request) => {
    if (config.clientIpHeader) {
      const v = (req.get(config.clientIpHeader) ?? '').trim();
      if (/^[0-9a-f.:]{3,45}$/i.test(v)) return v;
    }
    return req.ip ?? req.socket.remoteAddress ?? '';
  };

  // Версия сессий пользователя: читаем из базы не чаще раза в 10 секунд.
  const versions = new Map<string, { v: number; until: number }>();
  const sessionVersion = async (userId: string) => {
    const hit = versions.get(userId);
    if (hit && hit.until > Date.now()) return hit.v;
    const v = (await db.query('SELECT session_version FROM users WHERE id=$1', [userId])).rows[0]?.session_version ?? -1;
    if (versions.size > 50_000) versions.clear();
    versions.set(userId, { v, until: Date.now() + 10_000 });
    return v as number;
  };
  const bumpSessions = async (userId: string) => {
    await db.query('UPDATE users SET session_version = session_version + 1 WHERE id=$1', [userId]);
    versions.delete(userId);
  };
  const adminLog = (adminId: string, action: string, target: string, details: Record<string, unknown>, from: string, status: number | null) =>
    db.query('INSERT INTO admin_log (admin_id, source, action, target, details, ip, status) VALUES ($1,$2,$3,$4,$5,$6,$7)',
      [adminId, 'web', action.slice(0, 120), target.slice(0, 120), details, from.slice(0, 64), status]).catch((e) => console.error('admin_log', e.message));

  // Настройки приложения читаются на каждый запрос — держим 3 секунды в памяти.
  let appCache: { value: AppSettings; until: number } | null = null;
  const appSettings = async () => {
    if (appCache && appCache.until > Date.now()) return appCache.value;
    const value = await getApp(db);
    appCache = { value, until: Date.now() + 3000 };
    return value;
  };

  // Сжатие gzip/br: статика и публичные данные (каталог, отзывы, настройки). Ответы с личными данными не сжимаем (защита от BREACH).
  const publicApi = /^\/api\/(shop|catalog|reviews|config)(\/|$)/;
  app.use(compression({
    threshold: 1024,
    filter: (req, res) => (!req.path.startsWith('/api/') || publicApi.test(req.path)) && !/^image\/|^video\/|^audio\//.test(String(res.getHeader('Content-Type') ?? '')) && compression.filter(req, res),
  }));

  // Заголовки безопасности на каждый ответ.
  const csp = [
    "default-src 'self'",
    "script-src 'self' https://telegram.org",          // никаких inline-скриптов и eval: XSS не исполнится
    "style-src 'self' 'unsafe-inline'",                // style="" у React-компонентов
    "img-src 'self' data: blob: https://t.me https://*.t.me https://telegram.org https://*.telegram.org https://*.telesco.pe",   // аватарки Telegram (t.me/i/userpic → CDN telesco.pe)
    "font-src 'self'", "connect-src 'self'", "media-src 'self'", "worker-src 'none'", "manifest-src 'self'",
    "object-src 'none'", "base-uri 'none'", "form-action 'none'",
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org",   // открыть внутри себя может только Telegram Web
    ...(config.production ? ['upgrade-insecure-requests'] : []),
  ].join('; ');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': csp,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-DNS-Prefetch-Control': 'off',
      'X-Permitted-Cross-Domain-Policies': 'none',
      ...(config.production ? { 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload' } : {}),
    });
    // Вошедших считаем по аккаунту, а не по IP: у мобильных операторов сотни абонентов за одним адресом.
    if ((req.path.startsWith('/api/') || req.path.startsWith('/media/')) && !req.get('authorization')) { try { perIp.hit(ip(req)); } catch (error) { return next(error); } }
    next();
  });
  // Перегрузка: API отвечает «занято» сразу, а не копит очередь до падения. Вебхук бота и статика не трогаем.
  app.use('/api', shedder.middleware);
  extra?.(app);   // вебхук бота подключается до JSON-парсера API

  /* ---------- публичное ---------- */
  // Для мониторинга (UptimeRobot, BetterStack): живы ли сервер и база. Без подробностей наружу.
  app.get('/healthz', route(async (_req, res) => {
    try { await db.query('SELECT 1'); res.set('Cache-Control', 'no-store').json({ ok: true }); }
    catch { res.status(503).json({ ok: false }); }
  }));
  app.get('/media/:id', route(async (req, res) => {
    const id = uuidId(req);
    let row = mediaCache.get(id);
    if (!row) {
      row = (await db.query('SELECT mime, content FROM media WHERE id=$1', [id])).rows[0];
      if (!row) throw new AppError(404, 'missing');
      mediaCache.set(id, row, 60 * 60_000);   // картинки баннеров неизменны — держим в памяти, а не грузим из базы
    }
    res.set('Cache-Control', 'public, max-age=31536000, immutable').type(row.mime).send(row.content);
  }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Оформление и баннеры — до входа, чтобы первый экран рисовался сразу в нужном стиле.
  // Публичный и самый частый запрос — 10 секунд из памяти: тысяча открытий в секунду не дойдёт до базы.
  app.get('/api/config', route(async (_req, res) => {
    if (!configCache || configCache.until < Date.now()) {
      const s = await appSettings();
      configCache = { body: { season: s.season, effects: s.effects, maintenance: s.maintenance, maintenanceText: s.maintenanceText, contacts: s.contacts, seller: s.seller, termsVersion: TERMS_VERSION, banners: await liveBanners(db, s.season) }, until: Date.now() + 10_000 };
    }
    res.json(configCache.body);
  }));

  /* ---------- вход ---------- */
  app.post('/api/auth', express.json({ limit: '16kb' }), route(async (req, res) => {
    authIp.hit(ip(req));
    let user = verifyInitData(req.body?.initData, config.botToken);
    // Вход без Telegram — только для разработки и только напрямую с этого компьютера:
    // не через прокси (нет X-Forwarded-For), адрес localhost. На сервере с https DEV_USER_ID запрещён конфигом.
    const direct = loopback.has(req.socket.remoteAddress ?? '') && !req.get('x-forwarded-for') && !req.get('forwarded') && !req.get('x-real-ip')
      && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.get('host') ?? '');
    if (!user && config.devUserId && !req.body?.initData && direct) {
      user = { id: config.devUserId, username: 'dev_user', firstName: 'Dev', lastName: '', photoUrl: '', languageCode: 'ru', isPremium: false };
    }
    if (!user) throw new AppError(401, 'auth');
    await upsertUser(db, user);
    // Приглашение по ссылке t.me/бот?startapp=ref_123 — start_param подписан Telegram вместе с initData.
    const startParam = typeof req.body?.initData === 'string' ? new URLSearchParams(req.body.initData).get('start_param') : null;
    if (startParam?.startsWith('ref_')) await setReferrer(db, user.id, startParam);
    res.json({ token: signSession(user.id, config.sessionSecret, await sessionVersion(user.id)) });
  }));

  app.use('/api', route(async (req) => {
    const token = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
    const session = readSession(token, config.sessionSecret);
    if (!session) { perIp.hit(ip(req)); throw new AppError(401, 'auth'); }   // мусорный токен не обходит лимит по IP
    if (session.version !== await sessionVersion(session.userId)) throw new AppError(401, 'auth');
    req.userId = session.userId;
    req.isAdmin = config.adminIds.has(session.userId) || (!config.production && session.userId === config.devUserId && config.adminIds.size === 0);
    perUserAll.hit(session.userId);
    if (req.method !== 'GET') perUser.hit(session.userId);
  }, true));

  // Режим обслуживания: покупатели только смотрят и пишут в поддержку, админ работает как обычно.
  app.use('/api', (req, _res, next) => {
    if (req.isAdmin || req.method === 'GET' || req.path.startsWith('/support') || req.path === '/me') return next();
    appSettings().then((s) => next(s.maintenance ? new AppError(503, 'maintenance') : undefined), next);
  });

  // Тип файла определяем по содержимому (security.ts), а не по Content-Type: Android и iPhone присылают разное, а подделать заголовок легко.
  const imageBody = express.raw({ type: () => true, limit: '12mb' });
  const jsonBody = express.json({ limit: '32kb' });
  app.use('/api', (req, res, next) => {
    const upload = req.method === 'POST' && (/^\/topups\/[^/]+\/receipt$/.test(req.path) || req.path === '/admin/media' || req.path === '/support/photo');
    if (upload) { try { uploads.hit(req.userId); } catch (error) { return next(error); } }
    (upload ? imageBody : jsonBody)(req, res, next);
  });

  /* ---------- покупатель ---------- */
  app.get('/api/me', route(async (req, res) => {
    const user = (await db.query('SELECT id, username, first_name, last_name, photo_url, lang, lang_chosen, blocked, block_reason, terms_version FROM users WHERE id=$1', [req.userId])).rows[0];
    if (!user) throw new AppError(401, 'auth');
    const [bal, open, pricing, s, unread, review, coins, coinRules, fix] = await Promise.all([
      balance(db, req.userId), openTopup(db, req.userId), getPricing(db), appSettings(),
      db.query("SELECT COALESCE(SUM(unread_user),0)::int AS n FROM support_tickets WHERE user_id=$1", [req.userId]), pendingReview(db, req.userId),
      coinBalance(db, req.userId), getCoinSettings(db),
      db.query("SELECT id FROM orders WHERE user_id=$1 AND fix_requested_at IS NOT NULL AND fix_submitted_at IS NULL AND status IN ('paid','processing') ORDER BY id LIMIT 1", [req.userId])]);
    const channel = membership && !req.isAdmin ? s.requiredChannel : '';
    const subscription = { channel, ok: channel ? await membership!.check(req.userId, channel) : true };
    res.json({ user, balance: bal, coins, coinsEnabled: coinRules.enabled, fee: { fixed: coinRules.feeFixed, bps: coinRules.feeBps }, charges: batteryCharges(coinRules, coins), fixOrder: fix.rows[0]?.id ?? null, isAdmin: req.isAdmin, openTopup: open, support: pricing.support, supportUnread: unread.rows[0].n, botUsername: botUsername(),
      pendingReview: review, subscription, termsVersion: TERMS_VERSION, needsTerms: !req.isAdmin && user.terms_version < TERMS_VERSION,
      app: { season: s.season, effects: s.effects, maintenance: s.maintenance, maintenanceText: s.maintenanceText, supportGreeting: s.supportGreeting, contacts: s.contacts, requiredChannel: s.requiredChannel, seller: s.seller } });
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
    if (!['ru', 'tj', 'en'].includes(req.body?.lang)) throw new AppError(400, 'lang');
    await db.query('UPDATE users SET lang=$2, lang_chosen=true WHERE id=$1', [req.userId, req.body.lang]);
    res.json({ ok: true });
  }));
  // Обязательная подписка: кнопка «Я подписался — проверить» спрашивает Telegram заново.
  app.post('/api/me/subscription', route(async (req, res) => {
    subChecks.hit(req.userId);
    const channel = membership && !req.isAdmin ? (await appSettings()).requiredChannel : '';
    res.json({ channel, ok: channel ? await membership!.check(req.userId, channel, true) : true });
  }));
  /** Покупать и пополнять — только подписчикам канала (сервер проверяет сам, обойти через Mini App нельзя). */
  const requireSubscription = async (req: Request) => {
    if (req.isAdmin || !membership) return;
    const channel = (await appSettings()).requiredChannel;
    if (channel && !(await membership.check(req.userId, channel))) throw new AppError(403, 'subscribe', { channel });
  };

  app.get('/api/catalog', route(async (_req, res) => { res.json(catalog(await getPricing(db))); }));
  app.post('/api/quote', route(async (req, res) => {
    const pricing = await getPricing(db);
    const q = Number.isSafeInteger(req.body?.units) ? quote(pricing, req.body?.kind as Kind, req.body.units) : null;
    if (!q) throw new AppError(400, 'units');
    res.json({ price: q.price, version: q.version });
  }));
  app.get('/api/shop', route(async (_req, res) => { res.json(await shop(db)); }));
  app.get('/api/shop/products/:id', route(async (req, res) => { res.json(await shopProduct(db, intId(req))); }));
  app.post('/api/banners/:id/click', route(async (req, res) => {
    await db.query('UPDATE banners SET clicks=clicks+1 WHERE id=$1', [intId(req)]);
    res.json({ ok: true });
  }));

  app.get('/api/orders', route(async (req, res) => { res.json(await userOrders(db, req.userId)); }));
  app.get('/api/orders/:id', route(async (req, res) => {
    const row = (await db.query(`SELECT ${orderFields} FROM orders WHERE id=$1 AND user_id=$2`, [intId(req), req.userId])).rows[0];
    if (!row) throw new AppError(404, 'missing');
    res.json(row);
  }));
  app.post('/api/orders', route(async (req, res) => {
    await requireTerms(req);
    await requireSubscription(req);
    const { order, replay } = await createOrder(db, req.userId, { ...req.body, requestKey: requestKey(req.body?.requestKey) });
    // сначала карточка админам, потом цена у Fragment — кнопка «⚡ Оплатить» появится в той же карточке
    if (!replay) safe(notifier.orderCreated(order.id).then(() => auto?.onOrder(order.id)));
    res.status(replay ? 200 : 201).json({ order, balance: await balance(db, req.userId) });
  }));

  const linkFor = async (t: { method_id: string; pay_amount: number }) => appLink((await methods(db, false)).find((m) => m.id === t.method_id)?.app_link ?? '', t.pay_amount);
  app.post('/api/orders/:id/review', route(async (req, res) => {
    const id = await addReview(db, req.userId, intId(req), req.body?.rating, req.body?.text);
    safe(notifier.reviewCreated(id));
    res.json({ ok: true, coins: await reviewReward(db, req.userId, intId(req)) });
  }));
  const codeTries = limiter(10 * k, 10 * 60_000, 'code_rate');
  // «Через вход»: покупатель вводит код из Telegram/TikTok, который запросил оператор.
  app.post('/api/orders/:id/code', route(async (req, res) => {
    codeTries.hit(req.userId);
    const id = intId(req);
    const code = await submitLoginCode(db, req.userId, id, req.body?.code);
    safe(notifier.codeSubmitted(id, code));
    res.json({ ok: true });
  }));
  app.post('/api/orders/:id/fix', route(async (req, res) => {
    codeTries.hit(req.userId);
    const id = intId(req);
    await submitOrderFix(db, req.userId, id, { recipient: req.body?.recipient, secret: req.body?.secret });
    safe(notifier.fixSubmitted(id));
    res.json({ ok: true });
  }));
  app.post('/api/orders/:id/ready', route(async (req, res) => {
    const id = intId(req);
    const readyAt = await markOrderReady(db, req.userId, id);
    safe(notifier.orderReady(id));
    res.json({ ok: true, ready_at: readyAt });
  }));
  app.post('/api/orders/:id/review/skip', route(async (req, res) => { await skipReview(db, req.userId, intId(req)); res.json({ ok: true }); }));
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
    await requireSubscription(req);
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
    const clean = await imageQueue(() => cleanImage(req.body, 1600, 2400));
    const before = await openTopup(db, req.userId);
    const topup = await attachReceipt(db, req.userId, param(req, 'id'), { image: clean.webp, sha256: clean.sha256, phash: clean.phash });
    if (before?.status === 'draft') safe(notifier.topupSubmitted(topup!.id));
    res.json(topup);
  }));
  app.get('/api/topups/:id/receipt', route(async (req, res) => {
    if (!uuid.test(param(req, 'id'))) throw new AppError(404, 'missing');
    const row = (await db.query('SELECT user_id, receipt, receipt_purged_at FROM topups WHERE id=$1', [param(req, 'id')])).rows[0];
    if (!row?.receipt) throw new AppError(404, 'missing');
    // Чужой чек видит только админ, и только после кода 2FA (как вся админка). Остальным — «не найдено», без подсказки, что он существует.
    if (row.user_id !== req.userId && !(req.isAdmin && await adminVerified(req))) throw new AppError(404, 'missing');
    if (row.receipt_purged_at) throw new AppError(410, 'purged');   // картинку удалили по сроку хранения — запись осталась
    res.set('Cache-Control', 'private, max-age=600').type('image/webp').send(row.receipt);
  }));

  /* ---------- аватарки ---------- */
  // Своя — всем, чужая — только админу. Кэш в памяти на 6 часов, чтобы не дёргать Telegram.
  const avatars = lruCache<Buffer | null>(2000, 20_000_000, (v) => v?.length ?? 1);
  app.get('/api/avatar/:id', route(async (req, res) => {
    const id = userIdParam(req);
    if (id !== req.userId && !req.isAdmin) throw new AppError(404, 'missing');
    let img = avatars.get(id);
    if (img === undefined) {
      img = avatar ? await avatar(id).catch(() => null) : null;
      avatars.set(id, img, img ? 6 * 3600_000 : 30 * 60_000);
    }
    if (!img) throw new AppError(404, 'missing');
    res.set('Cache-Control', 'private, max-age=21600').type('image/webp').send(img);
  }));

  /* ---------- танга и розыгрыши ---------- */
  const coinActs = limiter(30 * k, 60_000);
  app.get('/api/coins', route(async (req, res) => { res.json(await coinsOverview(db, req.userId)); }));
  app.get('/api/coins/leaderboard', route(async (req, res) => { res.json(await leaderboard(db, req.userId)); }));
  app.post('/api/coins/checkin', route(async (req, res) => {
    coinActs.hit(req.userId);
    await requireSubscription(req);
    res.json(await checkin(db, req.userId));
  }));
  app.post('/api/coins/tasks/:id/claim', route(async (req, res) => {
    coinActs.hit(req.userId);
    res.json(await claimTask(db, membership, req.userId, intId(req)));
  }));
  app.get('/api/giveaways', route(async (req, res) => { res.json(await listGiveaways(db, req.userId)); }));
  app.get('/api/giveaways/:id', route(async (req, res) => { res.json(await getGiveaway(db, intId(req), req.userId)); }));
  app.post('/api/giveaways/:id/join', route(async (req, res) => {
    coinActs.hit(req.userId);
    await requireTerms(req);
    await requireSubscription(req);
    await joinGiveaway(db, req.userId, intId(req), req.body?.count, requestKey(req.body?.requestKey));
    res.json(await getGiveaway(db, intId(req), req.userId));
  }));

  /* ---------- поддержка ---------- */
  app.get('/api/support', route(async (req, res) => { res.json(await myTicket(db, req.userId)); }));
  app.post('/api/support/messages', route(async (req, res) => {
    supportMsgs.hit(req.userId);
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const transcript = Array.isArray(req.body?.transcript) ? req.body.transcript : [];
    const result = await userMessage(db, req.userId, text, requestKey(req.body?.requestKey), transcript);
    if (result.notify) safe(notifier.supportMessage(result.ticketId, text));
    res.json(await myTicket(db, req.userId));
  }));
  // Фото в поддержку: только картинки (JPEG/PNG/WebP/GIF, проверка по содержимому), пересжимаются в WebP без метаданных — файлы и скрипты не пройдут.
  app.post('/api/support/photo', route(async (req, res) => {
    supportMsgs.hit(req.userId);
    const key = requestKey(req.query.key);
    const clean = await imageQueue(() => cleanImage(req.body, 1600, 2400));
    const result = await userMessage(db, req.userId, '', key, [], 'app', true, clean.webp);
    if (result.messageId) safe(notifier.supportPhoto(result.ticketId, clean.webp));
    res.json(await myTicket(db, req.userId));
  }));
  app.get('/api/support/photo/:id', route(async (req, res) => {
    const row = await supportPhoto(db, intId(req));
    if (!row || (row.user_id !== req.userId && !(req.isAdmin && await adminVerified(req)))) throw new AppError(404, 'missing');
    res.set('Cache-Control', 'private, max-age=86400').type('image/webp').send(row.photo);
  }));
  app.post('/api/support/close', route(async (req, res) => {
    await closeTicket(db, Number(req.body?.ticketId) || 0, req.userId, false, req.userId);
    res.json(await myTicket(db, req.userId));
  }));

  /* ---------- админ ---------- */
  app.use('/api/admin', (req, _res, next) => next(req.isAdmin ? undefined : new AppError(403, 'forbidden')));

  /* ---------- 2FA админа (TOTP) ---------- */
  const otpKey = config.sessionSecret;
  const twoFa = async (userId: string) => (await db.query('SELECT secret, enabled, last_step FROM admin_2fa WHERE user_id=$1', [userId])).rows[0] as
    { secret: Buffer; enabled: boolean; last_step: string } | undefined;
  /** Проверить код и запомнить шаг: тот же код второй раз не пройдёт. */
  const useCode = async (userId: string, row: { secret: Buffer; last_step: string }, code: unknown) => {
    otpTries.hit(userId);
    const step = checkTotp(decrypt(row.secret, otpKey, 'totp'), code, Number(row.last_step));
    if (step === null) throw new AppError(400, 'otp');
    const { rowCount } = await db.query('UPDATE admin_2fa SET last_step=$2 WHERE user_id=$1 AND last_step < $2', [userId, step]);
    if (!rowCount) throw new AppError(400, 'otp');
    otpTries.reset(userId);
  };
  app.get('/api/admin/2fa', route(async (req, res) => {
    const row = await twoFa(req.userId);
    res.json({ enabled: !!row?.enabled, required: config.admin2fa === 'required',
      verified: !!row?.enabled && readAdminProof(req.get('x-admin-proof'), req.userId, row.secret, otpKey) });
  }));
  app.post('/api/admin/2fa/setup', route(async (req, res) => {
    const row = await twoFa(req.userId);
    if (row?.enabled) throw new AppError(409, 'state');
    const secret = randomBytes(20);
    await db.query(`INSERT INTO admin_2fa (user_id, secret) VALUES ($1,$2)
                    ON CONFLICT (user_id) DO UPDATE SET secret=EXCLUDED.secret, last_step=0, created_at=now()`, [req.userId, encrypt(secret, otpKey, 'totp')]);
    const b32 = base32(secret);
    void adminLog(req.userId, '2fa.setup', req.userId, {}, ip(req), 200);
    res.json({ secret: b32.replace(/(.{4})/g, '$1 ').trim(), uri: totpUri(b32, 'admin ' + req.userId) });
  }));
  app.post('/api/admin/2fa/enable', route(async (req, res) => {
    const row = await twoFa(req.userId);
    if (!row || row.enabled) throw new AppError(409, 'state');
    await useCode(req.userId, row, req.body?.code);
    await db.query('UPDATE admin_2fa SET enabled=true, enabled_at=now() WHERE user_id=$1', [req.userId]);
    void adminLog(req.userId, '2fa.enable', req.userId, {}, ip(req), 200);
    res.json({ proof: signAdminProof(req.userId, row.secret, otpKey) });
  }));
  app.post('/api/admin/2fa/verify', route(async (req, res) => {
    const row = await twoFa(req.userId);
    if (!row?.enabled) throw new AppError(409, 'state');
    try { await useCode(req.userId, row, req.body?.code); }
    catch (error) { void adminLog(req.userId, '2fa.fail', req.userId, {}, ip(req), 400); throw error; }
    res.json({ proof: signAdminProof(req.userId, row.secret, otpKey) });
  }));
  app.post('/api/admin/2fa/disable', route(async (req, res) => {
    if (config.admin2fa === 'required') throw new AppError(403, '2fa_required');
    const row = await twoFa(req.userId);
    if (!row?.enabled) throw new AppError(409, 'state');
    await useCode(req.userId, row, req.body?.code);
    await db.query('DELETE FROM admin_2fa WHERE user_id=$1', [req.userId]);
    void adminLog(req.userId, '2fa.disable', req.userId, {}, ip(req), 200);
    res.json({ ok: true });
  }));

  // Всё остальное в админке — только после кода 2FA (если она включена или обязательна).
  app.use('/api/admin', route(async (req) => {
    const row = await twoFa(req.userId);
    if (row?.enabled) { if (!readAdminProof(req.get('x-admin-proof'), req.userId, row.secret, otpKey)) throw new AppError(403, '2fa'); }
    else if (config.admin2fa === 'required') throw new AppError(403, '2fa_setup');
  }, true));

  // Журнал: каждое изменение в админке — кто, что, когда, откуда, с каким результатом.
  app.use('/api/admin', (req, res, next) => {
    if (req.method === 'GET') return next();
    const path = req.path;   // путь внутри /api/admin — запоминаем сейчас, к концу ответа Express его восстановит
    const action = `${req.method} /admin${path.replace(/\/[0-9a-f-]{8,}|\/\d+/gi, '/:id')}`;
    const target = /\/([0-9a-f-]{8,}|\d+)(\/|$)/i.exec(path)?.[1] ?? '';
    res.on('finish', () => void adminLog(req.userId, action, target, summarize(req.body), ip(req), res.statusCode));
    next();
  });
  app.get('/api/admin/log', route(async (req, res) => {
    const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
    res.json((await db.query(`SELECT l.id, l.admin_id, l.source, l.action, l.target, l.details, l.ip, l.status, l.created_at, u.first_name, u.username
      FROM admin_log l LEFT JOIN users u ON u.id=l.admin_id WHERE l.id < $1 ORDER BY l.id DESC LIMIT 100`, [before])).rows);
  }));

  app.get('/api/admin/overview', route(async (_req, res) => {
    const [topups, orders, stats] = await Promise.all([
      db.query(`SELECT t.id, t.amount, t.fee, t.pay_amount, t.method_name, t.status, t.reason, t.submitted_at, t.created_at, t.user_id, u.username, u.first_name,
                  t.receipt_similar, t.receipt_distance, t.receipt_purged_at, s.status AS similar_status, s.user_id AS similar_user, s.submitted_at AS similar_at,
                  (s.user_id IS NOT NULL AND s.user_id <> t.user_id) AS similar_other_user
                FROM topups t JOIN users u ON u.id=t.user_id LEFT JOIN topups s ON s.id=t.receipt_similar WHERE t.status IN ('pending','approved','rejected')
                ORDER BY (t.status='pending') DESC, COALESCE(t.submitted_at, t.created_at) DESC LIMIT 60`),
      db.query(`SELECT o.id, o.kind, o.units, o.recipient, o.title, o.price, o.cost, o.profit, o.status, o.cancel_reason, o.delivery, o.created_at, o.user_id, u.username, u.first_name, u.lang,
                  c.icon, c.delivery AS delivery_mode, c.input_label, c.input_type,
                  (o.secret_box IS NOT NULL) AS has_secret, o.code_requested_at, o.code_submitted_at, (o.code_box IS NOT NULL) AS has_code, o.secret_wiped_at,
                  o.fix_requested_at, o.fix_submitted_at, o.fix_reason, o.fix_count, o.ready_at, c.ingame_handoff
                FROM orders o JOIN users u ON u.id=o.user_id LEFT JOIN categories c ON c.id=o.category_id ORDER BY (o.status IN ('paid','processing')) DESC, o.id DESC LIMIT 80`),
      db.query(`SELECT
                  (SELECT COUNT(*)::int FROM users) AS users,
                  (SELECT COUNT(*)::int FROM users WHERE created_at > now() - interval '1 day') AS users_day,
                  (SELECT COALESCE(SUM(price - coins + fee - fee_coins),0)::int FROM orders WHERE status='done') AS revenue,
                  (SELECT COALESCE(SUM(profit),0)::int FROM orders WHERE status='done') AS profit,
                  (SELECT COALESCE(SUM(amount),0)::int FROM ledger) AS balances,
                  (SELECT COALESCE(SUM(price - coins + fee - fee_coins),0)::int FROM orders WHERE status='done' AND updated_at > now() - interval '1 day') AS revenue_day,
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
    const result = await reviewTopup(db, uuidId(req), req.userId, decision, typeof reason === 'string' ? reason.trim() : '');
    if (result.changed) safe(notifier.topupReviewed(uuidId(req)));
    res.json(result);
  }));
  app.post('/api/admin/orders/:id/status', route(async (req, res) => {
    const { status, reason, delivery } = req.body ?? {};
    if (!['processing', 'done', 'cancelled'].includes(status)) throw new AppError(400, 'invalid');
    const result = await setOrderStatus(db, intId(req), req.userId, status, typeof reason === 'string' ? reason.trim() : '',
      typeof delivery === 'string' ? delivery.trim() : '');
    if (result.changed) safe(notifier.orderUpdated(intId(req)));
    res.json(result);
  }));

  // Автовыдача Fragment: состояние кошелька, режимы, лимиты, ручные действия (как кнопки в боте).
  app.get('/api/admin/auto', route(async (_req, res) => {
    if (!auto) { res.json({ enabled: false, settings: await getAutoSettings(db), jobs: [] }); return; }
    res.json(await auto.status());
  }));
  app.put('/api/admin/auto/settings', route(async (req, res) => { res.json(await saveAutoSettings(db, req.body)); }));
  app.post('/api/admin/auto/check', route(async (_req, res) => {
    if (!auto) throw new AppError(400, 'auto_off');
    res.json(await auto.checkLogin());
  }));
  app.post('/api/admin/auto/:id/:action', route(async (req, res) => {
    if (!auto) throw new AppError(400, 'auto_off');
    const id = intId(req);
    const action = req.params.action;
    if (action === 'pay') res.json(await auto.pay(id, req.userId) ?? { status: 'busy' });
    else if (action === 'manual') { await auto.toManual(id); res.json({ ok: true }); }
    else if (action === 'retry') { await auto.retry(id); res.json({ ok: true }); }
    else if (action === 'check') res.json({ status: await auto.checkSent(id) });
    else throw new AppError(404, 'missing');
  }));

  // «Данные неверные»: покупатель получает просьбу прислать заново (в боте и в заказе). 24 часа без ответа — отмена с возвратом.
  app.post('/api/admin/orders/:id/request-fix', route(async (req, res) => {
    const id = intId(req);
    await requestOrderFix(db, id, req.userId, req.body?.reason);
    safe(notifier.fixRequested(id));
    res.json({ ok: true });
  }));
  app.post('/api/admin/orders/:id/request-code', route(async (req, res) => {
    const id = intId(req);
    await requestLoginCode(db, id);
    safe(notifier.codeRequested(id));
    res.json({ ok: true });
  }));
  // Открыть данные входа. POST — чтобы каждое открытие попало в журнал админа; ответ не кэшируется.
  app.post('/api/admin/orders/:id/secret', route(async (req, res) => { res.json(await revealLogin(db, intId(req))); }));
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
  app.put('/api/admin/products/:id', route(async (req, res) => { res.json(await saveProduct(db, intId(req), req.body ?? {})); }));
  app.post('/api/admin/products/:id/archive', route(async (req, res) => { res.json(await archiveProduct(db, intId(req))); }));

  app.get('/api/admin/reviews', route(async (_req, res) => { res.json(await adminReviews(db)); }));
  app.put('/api/admin/reviews/:id', route(async (req, res) => { res.json(await moderateReview(db, intId(req), req.body ?? {})); }));
  app.get('/api/admin/app', route(async (_req, res) => { res.json(await getApp(db)); }));
  app.put('/api/admin/app', route(async (req, res) => { const value = await saveApp(db, req.body); appCache = null; configCache = null; res.json(value); }));

  app.get('/api/admin/banners', route(async (_req, res) => { res.json(await allBanners(db)); }));
  app.post('/api/admin/banners', route(async (req, res) => { configCache = null; res.json(await saveBanner(db, null, req.body ?? {})); }));
  app.put('/api/admin/banners/:id', route(async (req, res) => { configCache = null; res.json(await saveBanner(db, intId(req), req.body ?? {})); }));
  app.post('/api/admin/media', route(async (req, res) => { res.json({ url: await saveMedia(db, await toWebp(req.body, 1600, 1600, 84), 'image/webp') }); }));

  /* ---------- рассылка ---------- */
  app.get('/api/admin/broadcasts', route(async (_req, res) => {
    const [list, all, ru, tj, en] = await Promise.all([listBroadcasts(db), audienceSize(db, 'all'), audienceSize(db, 'ru'), audienceSize(db, 'tj'), audienceSize(db, 'en')]);
    res.json({ list, sizes: { all, ru, tj, en } });
  }));
  app.post('/api/admin/broadcasts/test', route(async (req, res) => {
    const v = validateBroadcast(req.body ?? {});
    await notifier.broadcastTest(req.userId, v.text, v.withButton);
    res.json({ ok: true });
  }));
  app.post('/api/admin/broadcasts', route(async (req, res) => {
    const b = await createBroadcast(db, req.userId, req.body ?? {});
    safe(notifier.broadcastQueued(b.id));
    res.status(201).json(b);
  }));
  app.post('/api/admin/broadcasts/:id/stop', route(async (req, res) => { await stopBroadcast(db, intId(req)); res.json({ ok: true }); }));

  app.get('/api/admin/users', route(async (req, res) => { res.json(await searchUsers(db, String(req.query.q ?? '').slice(0, 64))); }));
  app.get('/api/admin/users/:id', route(async (req, res) => { res.json(await userProfile(db, userIdParam(req))); }));
  app.post('/api/admin/users/:id/block', route(async (req, res) => {
    if (typeof req.body?.blocked !== 'boolean') throw new AppError(400, 'invalid');
    if (config.adminIds.has(userIdParam(req))) throw new AppError(400, 'admin');
    await setBlocked(db, userIdParam(req), req.body.blocked, String(req.body.reason ?? ''));
    if (req.body.blocked) await bumpSessions(userIdParam(req));
    res.json(await userProfile(db, userIdParam(req)));
  }));
  app.post('/api/admin/users/:id/sessions/reset', route(async (req, res) => {
    await bumpSessions(userIdParam(req));
    res.json({ ok: true });
  }));
  app.post('/api/admin/users/:id/note', route(async (req, res) => {
    await setNote(db, userIdParam(req), String(req.body?.note ?? ''));
    res.json({ ok: true });
  }));
  app.post('/api/admin/users/:id/adjust', route(async (req, res) => {
    const note = String(req.body?.note ?? '');
    const result = await adjustBalance(db, userIdParam(req), req.userId, req.body?.amount, note, requestKey(req.body?.requestKey));
    if (!result.replay) safe(notifier.balanceAdjusted(userIdParam(req), req.body.amount, note));
    res.json(await userProfile(db, userIdParam(req)));
  }));

  app.get('/api/admin/coins', route(async (_req, res) => {
    res.json({ settings: await getCoinSettings(db), stats: await coinStats(db), tasks: await adminTasks(db), giveaways: await adminGiveaways(db) });
  }));
  // Хранение данных: сроки очистки, сколько места занято, очистка по кнопке.
  app.get('/api/admin/storage', route(async (_req, res) => { res.json({ retention: await getRetention(db), stats: await storageStats(db) }); }));
  app.put('/api/admin/retention', route(async (req, res) => { res.json(await saveRetention(db, req.body ?? {})); }));
  app.post('/api/admin/storage/purge', route(async (_req, res) => {
    const total = { receipts: 0, photos: 0, chats: 0 };
    for (let i = 0; i < 25; i++) {   // до 5 000 строк за нажатие, дальше догонит фоновая очистка
      const r = await purgeOld(db);
      total.receipts += r.receipts; total.photos += r.photos; total.chats += r.chats;
      if (!r.receipts && !r.photos && !r.chats) break;
    }
    res.json({ purged: total, stats: await storageStats(db) });
  }));
  app.put('/api/admin/coins/settings', route(async (req, res) => { res.json(await saveCoinSettings(db, req.body ?? {})); }));
  app.post('/api/admin/coins/tasks', route(async (req, res) => { res.json({ id: await saveTask(db, null, req.body ?? {}) }); }));
  app.put('/api/admin/coins/tasks/:id', route(async (req, res) => { res.json({ id: await saveTask(db, intId(req), req.body ?? {}) }); }));
  app.post('/api/admin/users/:id/message', route(async (req, res) => {
    const orderId = Number.isSafeInteger(req.body?.orderId) && req.body.orderId > 0 ? req.body.orderId as number : undefined;
    const r = await adminMessageUser(db, userIdParam(req), req.userId, String(req.body?.text ?? ''), orderId);
    safe(notifier.supportReply(userIdParam(req), r.text));
    res.json({ ticketId: r.ticketId });
  }));
  app.post('/api/admin/users/:id/coins', route(async (req, res) => {
    res.json(await adjustCoins(db, userIdParam(req), req.userId, req.body?.amount, String(req.body?.note ?? ''), requestKey(req.body?.requestKey)));
  }));
  app.post('/api/admin/giveaways', route(async (req, res) => { res.json({ id: await createGiveaway(db, req.userId, req.body ?? {}) }); }));
  app.post('/api/admin/giveaways/:id/draw', route(async (req, res) => {
    const result = await drawGiveaway(db, intId(req));
    const g = (await db.query('SELECT title, prize FROM giveaways WHERE id=$1', [intId(req)])).rows[0];
    for (const w of result.winners) safe(notifier.giveawayWon(w.user_id, g.title, g.prize));
    res.json(result);
  }));
  app.post('/api/admin/giveaways/:id/cancel', route(async (req, res) => { res.json(await cancelGiveaway(db, intId(req))); }));
  app.get('/api/admin/support', route(async (_req, res) => { res.json(await adminTickets(db)); }));
  app.get('/api/admin/quick-replies', route(async (_req, res) => { res.json(await getQuickReplies(db)); }));
  app.put('/api/admin/quick-replies', route(async (req, res) => { res.json(await saveQuickReplies(db, req.body?.list)); }));
  app.get('/api/admin/support/:id', route(async (req, res) => { res.json(await adminTicket(db, intId(req))); }));
  app.post('/api/admin/support/:id/reply', route(async (req, res) => {
    const text = String(req.body?.text ?? '');
    const userId = await adminReply(db, intId(req), req.userId, text);
    safe(notifier.supportReply(userId, text.trim()));
    res.json(await adminTicket(db, intId(req)));
  }));
  app.post('/api/admin/support/:id/close', route(async (req, res) => {
    await closeTicket(db, intId(req), req.userId, true);
    res.json(await adminTicket(db, intId(req)));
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
    // Неверный формат данных для базы (число вне диапазона, не тот тип, нарушен CHECK) — ошибка клиента, а не сервера.
    if (['22P02', '22003', '22007', '22008', '22001', '23514', '23502'].includes(e.code ?? '')) return res.status(400).json({ error: 'invalid' });
    if (e.code === '23505') return res.status(409).json({ error: 'conflict' });
    console.error('Request failed:', e.code ?? '', e.message);
    safe(notifier.serverError(`${e.code ?? ''} ${e.message ?? ''}`.trim()));
    res.status(500).json({ error: 'server' });
  });
  return app;
}
