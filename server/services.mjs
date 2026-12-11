import {settings,estimate,packages,pricingRoutes} from './pricing.mjs';
import {publicPackages,packageProposal} from './service-packages.mjs';
import {transaction} from './database.mjs';
const kinds={steam:{brand:'steam',kind:'topup',ru:'Пополнение Steam',tj:'Пуркунии Steam'},premium:{brand:'telegram',kind:'Premium',ru:'Telegram Premium',tj:'Telegram Premium'},stars:{brand:'telegram',kind:'Stars',ru:'Telegram Stars',tj:'Telegram Stars'}};
const fail=(res,status=400,error='invalid')=>res.status(status).json({error});
export function calculateQuote({cost,feeBps,marginBps,fixedFee=0}){
 if(!Number.isSafeInteger(cost)||cost<1||cost>100000000||!Number.isSafeInteger(fixedFee)||fixedFee<0||fixedFee>10000000||!Number.isSafeInteger(feeBps)||feeBps<0||feeBps>=10000||!Number.isSafeInteger(marginBps)||marginBps<0||marginBps>100000)throw Error('Invalid pricing');
 const amount=Math.ceil(((cost+fixedFee)*10000+cost*marginBps)/(10000-feeBps));
 if(amount>100000000)throw Error('Price too high');return amount;
}
export function serviceRoutes(app,db,{orderFields}){
 pricingRoutes(app,db);
 app.get('/api/service-packages',(_req,res)=>{const s=settings(db);res.set('Cache-Control','no-store').json({version:s.version,packages:packages(s)});});
 app.get('/api/owner/service-packages/:kind/:units',(req,res)=>{if(!req.identity.owner)return fail(res,403,'forbidden');res.json(packageProposal(req.params.kind,Number(req.params.units)));});
 const paid=id=>!!db.prepare('SELECT 1 FROM wallet_ledger WHERE orderId=? AND funds=\'bank\'').get(id)||!!db.prepare('SELECT 1 FROM stars_payments WHERE orderId=? AND paidAt IS NOT NULL').get(id);
 app.post('/api/service-orders',(req,res)=>{
  const {kind,units,requestKey}=req.body||{},spec=typeof kind==='string'&&Object.hasOwn(kinds,kind)?kinds[kind]:null;
  const currency=kind==='steam'&&req.body.currency==='USD'?'USD':'RUB';
  const recipient=typeof req.body?.recipient==='string'?req.body.recipient.trim().replace(/^@/,''):'';
  if(!spec||!Number.isSafeInteger(units)||typeof requestKey!=='string'||!/^[a-f0-9-]{36}$/i.test(requestKey)||
   !(kind==='steam'?/^[a-zA-Z0-9_]{3,64}$/:/^[a-zA-Z][a-zA-Z0-9_]{4,31}$/).test(recipient)||
   (kind==='premium'?![3,6,12].includes(units):kind==='stars'?(units<50||units>1000000):(units<100||units>10000000)))return fail(res);
  const result=transaction(db,()=>{
   const previous=db.prepare(`SELECT ${orderFields} FROM orders WHERE buyer=? AND requestKey=?`).get(req.identity.buyer,requestKey);
   if(previous)return previous.serviceKind===kind&&previous.recipient===recipient&&previous.units===units&&previous.serviceCurrency===currency&&previous.channel===(req.identity.channel||'telegram')?{data:previous}:{error:true};
   const product=db.prepare('SELECT p.id FROM products p JOIN brands b ON b.id=p.brandId WHERE b.slug=? AND p.kind=? ORDER BY p.id LIMIT 1').get(spec.brand,spec.kind);
   if(!product)return {missing:true};
   const suffix=kind==='stars'?units+' Stars':kind==='premium'?units+' мес.':(units/100).toFixed(2)+' '+currency;
   const row=db.prepare(`INSERT INTO orders(buyer,productId,nameRu,nameTj,amount,createdAt,requestKey,channel,serviceKind,recipient,units,quoteState) VALUES(?,?,?,?,NULL,?,?,?,?,?,?,'pending') RETURNING ${orderFields}`)
    .get(req.identity.buyer,product.id,spec.ru+' · '+suffix,spec.tj+' · '+(kind==='premium'?units+' моҳ':suffix),new Date().toISOString(),requestKey,req.identity.channel||'telegram',kind,recipient,units);
   if(currency==='USD')db.prepare('UPDATE orders SET serviceCurrency=? WHERE id=?').run(currency,row.id);
   const quote=estimate(settings(db),kind,units,currency);
   if(quote&&req.body.pricingVersion!==undefined){
    if(req.body.pricingVersion!==quote.version){db.prepare('DELETE FROM orders WHERE id=?').run(row.id);return {stale:true};}
    db.prepare("UPDATE orders SET amount=?,quoteState='quoted',quoteRevision=1 WHERE id=?").run(quote.amount,row.id);
    db.prepare('INSERT INTO service_quotes VALUES(?,?,?,?,?,?,?)').run(row.id,quote.cost,quote.feeBps,0,quote.fixedFee,quote.amount,new Date().toISOString());
   }
   return {data:db.prepare(`SELECT ${orderFields} FROM orders WHERE id=?`).get(row.id)};
  });if(result.stale)return fail(res,409,'price');if(result.error)return fail(res,409,'duplicate');if(result.missing)return fail(res,409,'unavailable');res.json(result.data);
 });
 app.post('/api/owner/service-orders/:id/quote',(req,res)=>{
  if(!req.identity.owner)return fail(res,403,'forbidden');
  const id=Number(req.params.id);let amount;try{amount=calculateQuote(req.body||{});}catch{return fail(res);}
  const result=transaction(db,()=>{
   const order=db.prepare('SELECT * FROM orders WHERE id=?').get(id);
   if(!order?.serviceKind||['closed','cancelled'].includes(order.status)||order.quoteState==='accepted'||paid(id))return false;
   const {cost,feeBps,marginBps,fixedFee=0}=req.body;
   db.prepare('INSERT INTO service_quotes VALUES(?,?,?,?,?,?,?) ON CONFLICT(orderId) DO UPDATE SET cost=excluded.cost,feeBps=excluded.feeBps,marginBps=excluded.marginBps,fixedFee=excluded.fixedFee,amount=excluded.amount,createdAt=excluded.createdAt').run(id,cost,feeBps,marginBps,fixedFee,amount,new Date().toISOString());
   db.prepare("UPDATE orders SET amount=?,quoteState='quoted',quoteRevision=quoteRevision+1 WHERE id=?").run(amount,id);return true;
  });return result?res.json({amount}):fail(res,409,'transition');
 });
 app.post('/api/orders/:id/accept-quote',(req,res)=>{
  const order=db.prepare('SELECT * FROM orders WHERE id=? AND buyer=?').get(Number(req.params.id),req.identity.buyer);
  if(!order)return fail(res,404,'missing');
  if(!order.serviceKind||!['quoted','accepted'].includes(order.quoteState)||order.amount!==req.body?.amount||order.quoteRevision!==req.body?.revision||['cancelled','closed'].includes(order.status))return fail(res,409,'price');
  db.prepare("UPDATE orders SET quoteState='accepted' WHERE id=?").run(order.id);res.json({ok:true});
 });
 app.get('/api/orders/:id/review',(req,res)=>{
  const order=db.prepare('SELECT id FROM orders WHERE id=? AND buyer=?').get(Number(req.params.id),req.identity.buyer);if(!order)return fail(res,404,'missing');
  res.json(db.prepare('SELECT rating,text,createdAt FROM order_reviews WHERE orderId=?').get(order.id)||null);
 });
 app.post('/api/orders/:id/review',(req,res)=>{
  const order=db.prepare('SELECT id,status FROM orders WHERE id=? AND buyer=?').get(Number(req.params.id),req.identity.buyer);if(!order)return fail(res,404,'missing');
  const {rating,text}=req.body||{};
  if(order.status!=='closed')return fail(res,409,'transition');if(!Number.isSafeInteger(rating)||rating<1||rating>5||typeof text!=='string'||text.trim().length>1000)return fail(res);
  const old=db.prepare('SELECT * FROM order_reviews WHERE orderId=?').get(order.id);if(old)return old.rating===rating&&old.text===text.trim()?res.json({ok:true}):fail(res,409,'duplicate');
  db.prepare('INSERT INTO order_reviews VALUES(?,?,?,?)').run(order.id,rating,text.trim(),new Date().toISOString());res.json({ok:true});
 });
 app.get('/api/owner/orders/:id/review',(req,res)=>{if(!req.identity.owner)return fail(res,403,'forbidden');res.json(db.prepare('SELECT rating,text,createdAt FROM order_reviews WHERE orderId=?').get(Number(req.params.id))||null);});
}
