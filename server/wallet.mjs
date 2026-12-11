import {bankLink} from './bank-methods.mjs';
import express from 'express';
import sharp from 'sharp';
import {randomUUID} from 'node:crypto';
import {transaction} from './database.mjs';
const fields='id,amount,method,status,createdAt,reason,funds';
const fail=(res,status=400)=>res.status(status).json({error:status===403?'forbidden':status===404?'missing':'invalid'});
export function walletRoutes(app,db,{demo,bankMethods=[]}){
 const balance=(buyer,funds='demo')=>db.prepare('SELECT coalesce(sum(amount),0) balance FROM wallet_ledger WHERE buyer=? AND funds=?').get(buyer,funds).balance;
 const methods=()=>bankMethods.length?bankMethods:db.prepare('SELECT * FROM wallet_methods').all().map(m=>({...m,funds:'demo',recipient:'',link:''}));
 const requestView=row=>({id:row.id,details:row.details,method:row.method,amount:row.amount,funds:row.funds,recipient:row.recipient,bankLink:row.bankLink});
 app.use('/api/wallet',(req,res,next)=>{
  if(!demo || req.identity.channel!=='web' || req.get('x-telegram-init-data')) return fail(res,403);
  next();
 });
 app.get('/api/wallet',(req,res)=>res.json({demo:!bankMethods.length,balance:balance(req.identity.buyer),bankBalance:balance(req.identity.buyer,'bank'),methods:methods().map(({link,...m})=>m),
  requests:db.prepare(`SELECT ${fields},details,recipient,bankLink FROM wallet_requests WHERE buyer=? ORDER BY createdAt DESC`).all(req.identity.buyer),
  history:db.prepare('SELECT id,amount,requestId,orderId,createdAt,funds FROM wallet_ledger WHERE buyer=? ORDER BY id DESC').all(req.identity.buyer)}));
 app.post('/api/wallet/requests',(req,res)=>{
  const {amount,method,requestKey}=req.body||{};
  if(!Number.isSafeInteger(amount)||amount<100||amount>10000000||typeof requestKey!=='string'||!/^[a-f0-9-]{36}$/i.test(requestKey))return fail(res);
  const chosen=methods().find(m=>m.id===method);
  if(!chosen)return fail(res);
  const old=db.prepare('SELECT * FROM wallet_requests WHERE buyer=? AND requestKey=?').get(req.identity.buyer,requestKey);
  if(old)return old.amount===amount&&old.method===method?res.json(requestView(old)):fail(res,409);
  const id=randomUUID();db.prepare("INSERT INTO wallet_requests(id,buyer,amount,method,details,status,createdAt,requestKey,funds,recipient,bankLink) VALUES(?,?,?,?,?,'draft',?,?,?,?,?)").run(id,req.identity.buyer,amount,method,chosen.details,new Date().toISOString(),requestKey,chosen.funds,chosen.recipient,bankLink(chosen,amount));
  res.status(201).json(requestView(db.prepare('SELECT * FROM wallet_requests WHERE id=?').get(id)));
 });
 app.post('/api/wallet/requests/:id/receipt',express.raw({type:['image/png','image/jpeg','image/webp'],limit:'3mb'}),async(req,res)=>{
  const current=db.prepare('SELECT * FROM wallet_requests WHERE id=? AND buyer=?').get(req.params.id,req.identity.buyer);
  if(!current)return fail(res,404);
  if(current.status!=='draft')return fail(res,409);
  if(!Buffer.isBuffer(req.body))return fail(res,415);
  try{const image=sharp(req.body,{limitInputPixels:16000000,animated:false});const meta=await image.metadata();if(!['png','jpeg','webp'].includes(meta.format))return fail(res,415);
   const normalized=await image.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp({quality:85}).toBuffer();
   const result=db.prepare("UPDATE wallet_requests SET receipt=?,status='pending' WHERE id=? AND buyer=? AND status='draft'").run(normalized,req.params.id,req.identity.buyer);
   if(!result.changes)return fail(res,409);res.json({ok:true});
  }catch{return fail(res,415);}
 });
 app.get('/api/receipts/:id',(req,res)=>{
  if(!demo)return fail(res,403);
  const row=db.prepare('SELECT buyer,receipt FROM wallet_requests WHERE id=?').get(req.params.id);
  if(!row || !row.receipt || (row.buyer!==req.identity.buyer&&!req.identity.owner))return fail(res,404);
  res.set({'Cache-Control':'no-store','Content-Disposition':'inline; filename="receipt.webp"'}).type('image/webp').send(Buffer.from(row.receipt));
 });
 app.post('/api/wallet/pay',(req,res)=>{
  const id=req.body?.orderId;if(!Number.isSafeInteger(id))return fail(res);
  const result=transaction(db,()=>{
   const order=db.prepare('SELECT * FROM orders WHERE id=? AND buyer=?').get(id,req.identity.buyer);
   if(!order||order.channel!=='web'||order.status==='cancelled')return false;
   if(db.prepare('SELECT 1 FROM wallet_ledger WHERE orderId=?').get(id))return true;
   if(order.serviceKind&&order.quoteState!=='accepted')return false;
   const funds=order.serviceKind?'bank':'demo';
   if(!order.amount||balance(req.identity.buyer,funds)<order.amount)return false;
   db.prepare('INSERT INTO wallet_ledger(buyer,amount,orderId,createdAt,funds) VALUES(?,?,?,?,?)').run(req.identity.buyer,-order.amount,id,new Date().toISOString(),funds);return true;
  });return result?res.json({demo:!db.prepare('SELECT serviceKind FROM orders WHERE id=?').get(id)?.serviceKind,paid:true}):fail(res,409);
 });
 app.use('/api/owner/wallet',(req,res,next)=>{if(!demo||!req.identity.owner)return fail(res,403);next();});
 app.get('/api/owner/wallet',(req,res)=>res.json({requests:db.prepare(`SELECT ${fields},operation FROM wallet_requests WHERE status!='draft' ORDER BY createdAt DESC`).all(),demo:!bankMethods.length,methods:methods().map(({link,...m})=>m)}));
 app.post('/api/owner/wallet/method',(req,res)=>{
  const {name,details}=req.body||{};
  if(typeof name!=='string'||!name.trim()||name.length>60||typeof details!=='string'||!/^TEST-[A-Z-]{3,80}$/.test(details))return fail(res);
  db.prepare("UPDATE wallet_methods SET name=?,details=? WHERE id='test'").run(name.trim(),details);res.json({ok:true});
 });
 app.post('/api/owner/wallet/:id/review',(req,res)=>{
  const {decision,reason}=req.body||{};
  const operation=typeof req.body?.operation==='string'?req.body.operation.trim().toUpperCase():undefined;
  if(!['approved','rejected'].includes(decision)||typeof reason!=='string'||!reason.trim()||reason.length>500||
    (decision==='approved'&&(typeof operation!=='string'||!/^[A-Za-z0-9-]{6,80}$/.test(operation))))return fail(res);
  try{const result=transaction(db,()=>{
   const row=db.prepare('SELECT * FROM wallet_requests WHERE id=?').get(req.params.id);if(!row)return 404;
   if(row.status!=='pending')return row.status===decision&&row.reason===reason.trim()&&(decision==='rejected'||row.operation===operation)?200:409;
   db.prepare('UPDATE wallet_requests SET status=?,reason=?,operation=?,reviewer=? WHERE id=?').run(decision,reason.trim(),decision==='approved'?operation:null,req.identity.buyer,row.id);
   if(decision==='approved')db.prepare('INSERT INTO wallet_ledger(buyer,amount,requestId,createdAt,funds) VALUES(?,?,?,?,?)').run(row.buyer,row.amount,row.id,new Date().toISOString(),row.funds);
   return 200;
  });return result===200?res.json({ok:true}):fail(res,result);}catch{return fail(res,409);}
 });
}
