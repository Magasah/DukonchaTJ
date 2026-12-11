import {settings as pricingSettings} from './pricing.mjs';
import {serviceRoutes} from './services.mjs';
import {starsTest} from './stars.mjs';
import {walletRoutes} from './wallet.mjs';
import {accounts,digest} from './accounts.mjs';
import express from 'express';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { equalSecret, telegramIdentity } from './auth.mjs';
import { register, rewards, settleClosedDemo, reverseDemo } from './rewards.mjs';
import { catalogRoutes } from './catalog.mjs';
import { statuses, transaction } from './database.mjs';

const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
const localPeers = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const forwardedHeaders = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'];
const orderFields = 'id, productId, nameRu, nameTj, amount, status, createdAt, channel, serviceKind, recipient, units, quoteState, quoteRevision, serviceCurrency';
const transition = {
  new: ['processing', 'closed', 'cancelled'],
  processing: ['closed', 'cancelled'],
  closed: [],
  cancelled: [],
};
const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const fail = (res, status, error) => res.status(status).json({ error });

export function requireTelegramConfig(token, ownerId, production) {
  if (production && !token) throw new Error('Telegram credentials are required in production.');
  if (token && (!/^[1-9]\d*$/.test(ownerId) || !Number.isSafeInteger(Number(ownerId)))) {
    throw new Error('Set a valid TELEGRAM_OWNER_ID in Telegram mode.');
  }
}

export function createApp(db, {
  bankMethods = [], starsInvoice = null, webOrigin = '', googleId = '', googleSecret = '', token = '', ownerId = '', ownerKey = '', support = '', serveUI = true,
  production = process.env.NODE_ENV === 'production', mainApp = process.env.MAIN_MINI_APP === '1',
} = {}) {
  requireTelegramConfig(token, ownerId, production);
  const app = express();
  const demo = !token && !production;
  const access = accounts(db,{demo,origin:webOrigin,googleId,googleSecret});
  const demoOwnerEnabled = demo && ownerKey.length >= 24;
  const ownerProof = demoOwnerEnabled ? createHash('sha256').update(ownerKey).digest('hex') : '';
  const starsView = (item,req) => starsInvoice && !item.serviceKind && req.identity.channel!=='web' ? {...item,starsAmount:10} : item;
  const supportUsername = /^@?[A-Za-z][A-Za-z0-9_]{4,31}$/.test(support) ? support.replace(/^@/, '') : '';
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://*.telegram.org https://telegram.org https://t.me https://*.t.me https://*.googleusercontent.com; connect-src 'self'; frame-ancestors 'self' https://*.telegram.org https://telegram.org; base-uri 'none'; form-action 'self'",
    });
    if (demo && (!localHosts.has(req.hostname) || !localPeers.has(req.socket.remoteAddress) ||
        forwardedHeaders.some((header) => req.get(header) !== undefined))) {
      return fail(res, 403, 'forbidden');
    }
    next();
  });

  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.get('origin');
      if (req.get('sec-fetch-site') === 'cross-site' ||
          (origin && origin !== `http://${req.get('host')}` && origin !== `https://${req.get('host')}`)) {
        return fail(res, 403, 'forbidden');
      }
      if (req.path !== '/owner/media' && !/^\/wallet\/requests\/[a-f0-9-]+\/receipt$/.test(req.path) && !req.is('application/json')) return fail(res, 415, 'invalid');
    }
    next();
  }, express.json({ limit: '32kb' }), access.middleware);
  access.publicRoutes(app);
  const displayRates=JSON.parse(readFileSync(new URL('./display-rates.json',import.meta.url),'utf8').replace(/^\uFEFF/,''));
  app.get('/api/display-rates',(_req,res)=>res.json(displayRates));
  app.use('/api', (req, res, next) => {
    if(req.get('x-dukoncha-channel')==='web'){
      if(!req.webIdentity || req.get('x-telegram-init-data')) return fail(res,401,'auth');
      req.identity=req.webIdentity; return next();
    }
    const initData = req.get('x-telegram-init-data');
    if (!demo) {
      const verified = telegramIdentity(initData, token);
      if (!verified || db.prepare('SELECT 1 FROM revoked_telegram WHERE hash=? AND expires>?').get(digest(initData || ''),Date.now()/1000)) return fail(res, 401, 'auth');
      req.identity = { ...verified, buyer: 'telegram:' + verified.id, owner: verified.id === ownerId };
      return next();
    }
    if (initData !== undefined) return fail(res, 401, 'auth');
    let id = /(?:^|;\s*)dukoncha_demo=([a-f0-9]{64})(?:;|$)/.exec(req.get('cookie') ?? '')?.[1];
    let session = id && db.prepare('SELECT ownerProof FROM demo_sessions WHERE id = ?').get(id);
    const fresh = !session;
    if (!session) {
      // Only the bootstrap creates a session. Parallel reads cannot replace its cookie.
      if (req.method !== 'GET' || req.path !== '/session') return fail(res, 401, 'auth');
      id = randomBytes(32).toString('hex');
      db.prepare('INSERT INTO demo_sessions (id) VALUES (?)').run(id);
      res.cookie('dukoncha_demo', id, { httpOnly: true, sameSite: 'strict', maxAge: 30 * 86400_000 });
      session = { ownerProof: '' };
    }
    req.identity = { buyer: `demo:${id}`, owner: demoOwnerEnabled && session.ownerProof === ownerProof, sessionId: id, fresh };
    next();
  });

  walletRoutes(app,db,{demo,bankMethods});
  serviceRoutes(app,db,{orderFields});
  app.post('/api/stars/invoice',async(req,res)=>{
    if(!starsInvoice || production || !req.identity.buyer.startsWith('telegram:') || req.identity.channel==='web')return fail(res,403,'forbidden');
    if(!Number.isSafeInteger(req.body?.orderId))return fail(res,400,'invalid');
    const order=db.prepare('SELECT o.*,p.demo productDemo FROM orders o JOIN products p ON p.id=o.productId WHERE o.id=? AND o.buyer=?').get(req.body.orderId,req.identity.buyer);
    if(!order || order.channel!=='telegram' || !order.productDemo || order.status==='cancelled')return fail(res,409,'unavailable');
    const intent=starsTest(db).create(order.id,req.identity.buyer,10);
    if(intent.paidAt)return res.json({test:true,paid:true});
    try{const url=await starsInvoice({title:order.nameRu,description:'Dukoncha test order',payload:intent.id,currency:'XTR',prices:[{label:'Demo',amount:intent.amount}]});
      if(typeof url!=='string'||!/^https:\/\/t\.me\//.test(url))return fail(res,502,'server');
      res.json({test:true,url});
    }catch{return fail(res,502,'server');}
  });
  app.post('/api/security/web-link',(req,res)=>{
    if(demo || !webOrigin || !webOrigin.startsWith('https://') || req.identity.channel==='web' || req.identity.authDate<Math.floor(Date.now()/1000)-300) return fail(res,403,'forbidden');
    const raw=randomBytes(32).toString('base64url');
    db.prepare("INSERT INTO challenges VALUES(?,'handoff',?,?,?)").run(digest(raw),req.identity.buyer,JSON.stringify({name:req.identity.name,avatar:req.identity.avatar}),Math.floor(Date.now()/1000)+60);
    res.json({url:webOrigin+'/web#handoff/'+raw});
  });
  app.get('/api/session', (req, res) => {
    const { buyer, owner, name, avatar, username, channel } = req.identity;
    const start = demo ? (req.identity.fresh && req.query.startapp) : (mainApp && req.identity.start);
    register(db,buyer,start);
    const { notifications } = db.prepare('SELECT notifications FROM profiles WHERE buyer=?').get(buyer);
    res.json({ demo, owner, demoOwnerEnabled, starsEnabled:!!starsInvoice && !production, supportUsername: supportUsername || pricingSettings(db).support, name, avatar, username, channel: channel || 'telegram', notifications: !!notifications });
  });
  app.get('/api/rewards', (req,res) => {
    const data = rewards(db,req.identity.buyer,demo,mainApp);
    return data ? res.json(data) : fail(res,404,'missing');
  });
  app.patch('/api/profile', (req, res) => {
    if (typeof req.body?.notifications !== 'boolean') return fail(res, 400, 'invalid');
    const result = db.prepare('UPDATE profiles SET notifications=? WHERE buyer=?')
      .run(Number(req.body.notifications), req.identity.buyer);
    if (!result.changes) return fail(res, 404, 'missing');
    res.json({ saved: true });
  });
  app.post('/api/logout', (req, res) => {
    if (!demo) { db.prepare('INSERT OR REPLACE INTO revoked_telegram VALUES(?,?)').run(digest(req.get('x-telegram-init-data')), Math.floor(Date.now()/1000)+3600); return res.json({signedOut:true}); }
    db.prepare('DELETE FROM demo_sessions WHERE id=?').run(req.identity.sessionId);
    res.clearCookie('dukoncha_demo', { sameSite: 'strict', httpOnly: true });
    res.json({ signedOut: true });
  });
  app.post('/api/demo-owner', (req, res) => {
    if (req.identity.channel==='web' || !demoOwnerEnabled) return fail(res, 404, 'missing');
    const { key, signOut } = req.body ?? {};
    if (signOut !== true && (typeof key !== 'string' || !equalSecret(key, ownerKey))) {
      return fail(res, 403, 'forbidden');
    }
    db.prepare('UPDATE demo_sessions SET ownerProof = ? WHERE id = ?').run(signOut === true ? '' : ownerProof, req.identity.sessionId);
    res.json({ owner: signOut !== true });
  });

  app.get('/api/products', (req, res) => {
    res.json(db.prepare('SELECT * FROM storefront ORDER BY sectionOrder,brandOrder,id').all().map(item=>starsView(item,req)));
  });
  app.get('/api/orders', (req, res) => {
    res.json(db.prepare(`SELECT ${orderFields} FROM orders WHERE buyer = ? ORDER BY id DESC`).all(req.identity.buyer).map(item=>starsView(item,req)));
  });
  app.get('/api/orders/:id/payment',(req,res)=>{
    const order=db.prepare('SELECT id FROM orders WHERE id=? AND buyer=?').get(Number(req.params.id),req.identity.buyer);
    if(!order)return fail(res,404,'missing');
    res.json({starsTestPaid:!!db.prepare('SELECT 1 FROM stars_payments WHERE orderId=? AND paidAt IS NOT NULL').get(order.id),webPaid:!!db.prepare('SELECT 1 FROM wallet_ledger WHERE orderId=?').get(order.id)});
  });
  app.get('/api/orders/:id', (req, res) => {
    const order = db.prepare(`SELECT ${orderFields} FROM orders WHERE id = ? AND buyer = ?`)
      .get(Number(req.params.id), req.identity.buyer);
    if (!order) return fail(res, 404, 'missing');
    res.json(starsView(order,req));
  });
  app.post('/api/orders', (req, res) => {
    const { productId, amount, requestKey } = req.body ?? {};
    if (!integer(productId, 1, Number.MAX_SAFE_INTEGER) || !integer(amount, 1, 100_000_000) ||
        typeof requestKey !== 'string' || !/^[a-f0-9-]{36}$/i.test(requestKey)) {
      return fail(res, 400, 'invalid');
    }
    const { buyer } = req.identity;
    const result = transaction(db, () => {
      const previous = db.prepare(`SELECT ${orderFields} FROM orders WHERE buyer = ? AND requestKey = ?`).get(buyer, requestKey);
      if (previous) {
        return previous.channel === (req.identity.channel || 'telegram') && previous.productId === productId && previous.amount === amount
          ? { status: 200, data: previous }
          : { status: 409, error: 'duplicate' };
      }
      const product = db.prepare('SELECT * FROM storefront WHERE id = ?').get(productId);
      if (!product || product.stock === 0) return { status: 409, error: 'unavailable' };
      if (product.amount !== amount) return { status: 409, error: 'price' };
    db.prepare('UPDATE products SET stock = stock - 1, revision = revision + 1 WHERE id = ?').run(productId);
      const order = db.prepare(`
        INSERT INTO orders (buyer, productId, nameRu, nameTj, amount, createdAt, requestKey, channel)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${orderFields}
      `).get(buyer, productId, product.nameRu, product.nameTj, product.amount, new Date().toISOString(), requestKey, req.identity.channel || 'telegram');
      return { status: 201, data: order };
    });
    if (result.error) return fail(res, result.status, result.error);
    res.status(result.status).json(starsView(result.data,req));
  });

  app.use('/api/owner', (req, res, next) => {
    if (!req.identity.owner) return fail(res, 403, 'forbidden');
    next();
  });
  app.get('/api/owner', (_req, res) => {
    res.json({
      sections: db.prepare('SELECT * FROM sections ORDER BY position,id').all(),
      brands: db.prepare('SELECT * FROM brands ORDER BY position,id').all(),
      products: db.prepare('SELECT * FROM products ORDER BY id').all(),
      orders: db.prepare(`SELECT ${orderFields} FROM orders ORDER BY id DESC`).all(),
    });
  });
  catalogRoutes(app, db);
  app.patch('/api/owner/orders/:id', (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status;
    if (!statuses.includes(status)) return fail(res, 400, 'invalid');
    const result = transaction(db, () => {
      const order = db.prepare(`SELECT ${orderFields} FROM orders WHERE id = ?`).get(id);
      if (!order) return { status: 404, error: 'missing' };
      if(order.serviceKind && ['processing','closed'].includes(status) && (order.quoteState!=='accepted' || (!db.prepare("SELECT 1 FROM wallet_ledger WHERE orderId=? AND funds='bank'").get(id) && !db.prepare('SELECT 1 FROM stars_payments WHERE orderId=? AND paidAt IS NOT NULL').get(id))))return {status:409,error:'transition'};
      if(status==='cancelled' && (db.prepare('SELECT 1 FROM wallet_ledger WHERE orderId=?').get(id) || db.prepare('SELECT 1 FROM stars_payments WHERE orderId=? AND paidAt IS NOT NULL').get(id)))return {status:409,error:'transition'};
      if (status === order.status) return { data: order };
      const cancellation = demo && order.status === 'closed' && status === 'cancelled';
      if (!cancellation && !transition[order.status].includes(status)) return { status: 409, error: 'transition' };
      if (status === 'cancelled') {
        if (cancellation) reverseDemo(db,id,order.amount,true);
        if(!order.serviceKind)db.prepare('UPDATE products SET stock = stock + 1, revision = revision + 1 WHERE id = ?').run(order.productId);
      }
      const updated = db.prepare(`UPDATE orders SET status = ? WHERE id = ? RETURNING ${orderFields}`).get(status, id);
      if (demo && !order.serviceKind && status === 'closed') settleClosedDemo(db,id);
      return { data: updated };
    });
    if (result.error) return fail(res, result.status, result.error);
    res.json(result.data);
  });
  app.use('/api', (_req, res) => fail(res, 404, 'missing'));

  if (serveUI) {
    const dist = new URL('../dist/', import.meta.url);
    const html = readFileSync(new URL('index.html', dist), 'utf8');
    const document = demo ? html : html.replace('<head>', '<head>\n<script src="https://telegram.org/js/telegram-web-app.js?65"></script>');
    app.get(['/','/web'], (_req, res) => res.set('Cache-Control', 'no-store').type('html').send(_req.path==='/web' ? html : document));
    app.use('/assets', express.static(fileURLToPath(new URL('assets/', dist)), { immutable: true, maxAge: '1y' }));
  }
  app.use((_req, res) => fail(res, 404, 'missing'));
  app.use((error, _req, res, _next) => {
    if (error.status >= 400 && error.status < 500) return fail(res, error.status, 'invalid');
    console.error('Request failed', error.code ?? error.name);
    fail(res, 500, 'server');
  });
  return app;
}
