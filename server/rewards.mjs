import { randomBytes } from 'node:crypto';
import { transaction } from './database.mjs';

export function register(db, buyer, start) {
  const code = typeof start === 'string' && /^ref_[a-zA-Z0-9_-]{24}$/.test(start) ? start.slice(4) : null;
  db.prepare(`INSERT INTO profiles(buyer,invite,inviter)
    SELECT ?,?,(SELECT buyer FROM profiles WHERE invite=? AND buyer<>?
          AND NOT EXISTS(SELECT 1 FROM orders WHERE buyer=?))
    WHERE NOT EXISTS(SELECT 1 FROM profiles WHERE buyer=?)`)
    .run(buyer,randomBytes(18).toString('base64url'),code,buyer,buyer,buyer);
}

const points = (base,rate) => Math.floor(base * rate / 10000);

// Called inside the order status transaction. Amounts are stored in hundredths.
export function settleClosedDemo(db, orderId) {
  const order = db.prepare(`SELECT o.buyer,o.amount,p.inviter FROM orders o JOIN profiles p ON p.buyer=o.buyer
    WHERE o.id=? AND o.status='closed' AND o.buyer LIKE 'demo:%' AND p.inviter IS NOT NULL`).get(orderId);
  if (!order) return;
  const rate = db.prepare('SELECT 1 FROM demo_settlements WHERE buyer=?').get(order.buyer) ? 3 : 5;
  const result = db.prepare(`INSERT INTO demo_settlements(orderId,buyer,inviter,base,rate) VALUES(?,?,?,?,?)
    ON CONFLICT(orderId) DO NOTHING`).run(orderId,order.buyer,order.inviter,order.amount,rate);
  if (result.changes) db.prepare("INSERT INTO demo_points(orderId,event,delta,refunded) VALUES(?,'earned',?,0)")
    .run(orderId,points(order.amount,rate));
}

export function reverseDemo(db, orderId, total, cancel = false) {
  const row = db.prepare('SELECT * FROM demo_settlements WHERE orderId=?').get(orderId);
  if (!row || !Number.isSafeInteger(total) || total <= row.refunded || total > row.base) return false;
  const delta = points(row.base-total,row.rate) - points(row.base-row.refunded,row.rate);
  db.prepare('UPDATE demo_settlements SET refunded=? WHERE orderId=?').run(total,orderId);
  db.prepare('INSERT INTO demo_points(orderId,event,delta,refunded) VALUES(?,?,?,?)')
    .run(orderId,cancel ? 'cancelled' : 'refund',delta,total);
  return true;
}

// Local server-side fixture for cumulative partial refunds. No client settlement endpoint.
export function refundDemo(db, orderId, total) {
  return transaction(db, () => reverseDemo(db,orderId,total));
}

export function rewards(db,buyer,demo,mainApp) {
  const profile = db.prepare('SELECT invite FROM profiles WHERE buyer=?').get(buyer);
  if (!profile) return null;
  const start = 'ref_'+profile.invite;
  const link = demo ? '/?startapp='+start : mainApp ? 'https://t.me/DukonchaTJBot?startapp='+start : '';
  const invited = db.prepare('SELECT count(*) AS n FROM profiles WHERE inviter=?').get(buyer).n;
  const buyers = db.prepare('SELECT count(DISTINCT buyer) AS n FROM demo_settlements WHERE inviter=?').get(buyer).n;
  const history = db.prepare(`SELECT p.event,p.delta,p.createdAt,s.rate FROM demo_points p JOIN demo_settlements s ON s.orderId=p.orderId
    WHERE s.inviter=? ORDER BY p.id DESC`).all(buyer);
  const pending = db.prepare(`SELECT o.amount, EXISTS(SELECT 1 FROM demo_settlements s WHERE s.buyer=o.buyer) AS bought,
    row_number() OVER (PARTITION BY o.buyer ORDER BY o.id) AS seq
    FROM orders o JOIN profiles p ON p.buyer=o.buyer WHERE p.inviter=? AND o.serviceKind='' AND o.status IN ('new','processing')`).all(buyer);
  return {link,invited,buyers,history,
    pending:demo ? pending.reduce((sum,o)=>sum+points(o.amount,!o.bought && o.seq===1 ? 5 : 3),0) : 0,
    confirmed:history.reduce((sum,e)=>sum+e.delta,0),
    reversed:history.reduce((sum,e)=>sum-Math.min(e.delta,0),0)};
}
