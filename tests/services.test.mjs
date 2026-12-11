import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {fixture} from './account-fixture.mjs';
import {calculateQuote} from '../server/services.mjs';
test('pricing covers cost, fixed fee, percentage commission and chosen margin',()=>{
 assert.equal(calculateQuote({cost:10000,feeBps:500,marginBps:1000,fixedFee:100}),11685);
 for(const cost of [1,999,1000000])for(const feeBps of [0,250,9000])for(const marginBps of [0,1000,5000]){
  const amount=calculateQuote({cost,feeBps,marginBps,fixedFee:50});assert.ok(amount*(10000-feeBps)>=(cost+50)*10000+cost*marginBps);
 }
 assert.throws(()=>calculateQuote({cost:100,feeBps:10000,marginBps:0}));assert.throws(()=>calculateQuote({cost:100,feeBps:0,marginBps:-100}));
});
test('manual service order, quote confirmation, isolated bank payment, completion and owned review',async()=>{
 const bankMethods=[{id:'dc',name:'DC City',funds:'bank',recipient:'TEST ONLY',details:'+992 000000000',link:'https://pay.dc.tj/?a=0000000000000000&s=1&f1=133'}];
 const f=await fixture({bankMethods});try{
  const c=f.client(),other=f.client(),admin=f.client('telegram');await c('/access/demo','POST',{});await other('/access/demo','POST',{});await admin('/session');await admin('/demo-owner','POST',{key:'test-only-owner-key-123456789'});
  const body={kind:'stars',recipient:'@example_user',units:100,requestKey:randomUUID()};
  const replies=await Promise.all([c('/service-orders','POST',body),c('/service-orders','POST',body)]);assert.deepEqual(replies.map(r=>r.status),[200,200]);const order=replies[0].data;assert.equal(order.id,replies[1].data.id);assert.equal(order.amount,null);assert.equal(order.recipient,'example_user');
  assert.equal((await c('/service-orders','POST',{...body,units:101})).status,409);
  assert.equal((await c('/service-orders','POST',{...body,recipient:'bad password value'})).status,400);
  assert.equal((await other('/orders/'+order.id)).status,404);assert.equal((await c('/wallet/pay','POST',{orderId:order.id})).status,409);
  assert.equal((await admin('/owner/orders/'+order.id,'PATCH',{status:'closed'})).status,409);
  assert.equal((await c('/orders/'+order.id+'/review','POST',{rating:5,text:'early'})).status,409);
  const quote={cost:1000,feeBps:500,marginBps:1000,fixedFee:0};assert.equal((await c('/owner/service-orders/'+order.id+'/quote','POST',quote)).status,403);
  assert.equal((await admin('/owner/service-orders/'+order.id+'/quote','POST',quote)).status,200);
  const priced=(await c('/orders/'+order.id)).data;assert.equal(priced.amount,1158);assert.equal(priced.quoteState,'quoted');
  assert.equal((await c('/orders/'+order.id+'/accept-quote','POST',{amount:1,revision:priced.quoteRevision})).status,409);
  assert.equal((await c('/orders/'+order.id+'/accept-quote','POST',{amount:priced.amount,revision:priced.quoteRevision})).status,200);
  assert.equal((await admin('/owner/service-orders/'+order.id+'/quote','POST',quote)).status,409);
  const deposit=(await c('/wallet/requests','POST',{amount:10000,method:'dc',requestKey:randomUUID()})).data;
  const receipt=await sharp({create:{width:10,height:10,channels:3,background:'#fff'}}).png().toBuffer();await c('/wallet/requests/'+deposit.id+'/receipt','POST',receipt);await admin('/owner/wallet/'+deposit.id+'/review','POST',{decision:'approved',reason:'TEST ONLY',operation:'SERVICE-TEST-1'});
  const payments=await Promise.all([c('/wallet/pay','POST',{orderId:order.id}),c('/wallet/pay','POST',{orderId:order.id})]);assert.deepEqual(payments.map(p=>p.status),[200,200]);assert.equal((await c('/wallet')).data.bankBalance,10000-priced.amount);
  assert.equal((await admin('/owner/orders/'+order.id,'PATCH',{status:'closed'})).status,200);assert.equal((await c('/orders/'+order.id)).data.status,'closed');
  assert.equal((await other('/orders/'+order.id+'/review','POST',{rating:5,text:'wrong buyer'})).status,404);
  assert.equal((await c('/orders/'+order.id+'/review','POST',{rating:6,text:'bad rating'})).status,400);
  assert.equal((await c('/orders/'+order.id+'/review','POST',{rating:5,text:'Спасибо'})).status,200);
  assert.equal((await c('/orders/'+order.id+'/review','POST',{rating:5,text:'Спасибо'})).status,200);
  assert.equal((await admin('/owner/orders/'+order.id+'/review')).data.rating,5);assert.equal(f.db.prepare('SELECT count(*) n FROM order_reviews').get().n,1);
  assert.equal(f.db.prepare('PRAGMA foreign_key_check').all().length,0);
 }finally{f.close();}
});


test('pricing settings persist, owner-only, stale tariff rejected, Steam USD and existing snapshots',async()=>{
 const f=await fixture();try{
 const c=f.client(),admin=f.client('telegram');await c('/access/demo','POST',{});await admin('/session');await admin('/demo-owner','POST',{key:'test-only-owner-key-123456789'});
 assert.equal((await c('/owner/pricing')).status,403);
 const config=(await admin('/owner/pricing')).data;
 assert.equal((await c('/owner/pricing','PUT',config)).status,403);
 assert.equal((await admin('/owner/pricing','PUT',{...config,saleFee:100})).status,400);
 assert.equal((await admin('/owner/pricing','PUT',{...config,rate:0})).status,400);
 const packages=(await c('/service-packages')).data;assert.equal(packages.packages.stars.find(p=>p.units===100).amount,2100);
 const body={kind:'steam',currency:'USD',units:500,recipient:'steam_login',requestKey:randomUUID(),pricingVersion:packages.version};
 const order=(await c('/service-orders','POST',body)).data;assert.equal(order.serviceCurrency,'USD');assert.equal(order.amount,5158);assert.match(order.nameRu,/5.00 USD/);
 assert.equal((await c('/service-orders','POST',body)).data.id,order.id);
 assert.equal((await c('/owner/orders/'+order.id+'/economics')).status,403);
 const economics=(await admin('/owner/orders/'+order.id+'/economics')).data;assert.equal(economics.profit,113);
 const change={...config,rate:0.12,purchaseFee:3,saleFee:5,fixedFee:1,markup:20};assert.equal((await admin('/owner/pricing','PUT',change)).status,200);
 assert.equal((await admin('/owner/pricing','PUT',change)).status,409);
 assert.equal((await c('/service-orders','POST',{...body,requestKey:randomUUID()})).status,409);
 assert.equal((await c('/orders/'+order.id)).data.amount,order.amount);
 const fresh=(await c('/service-packages')).data;assert.equal(fresh.version,packages.version+1);
 const next=(await c('/service-orders','POST',{...body,units:1000,pricingVersion:fresh.version,requestKey:randomUUID()})).data;assert.ok(next.amount>order.amount);
 const nextEconomics=(await admin('/owner/orders/'+next.id+'/economics')).data;assert.ok(nextEconomics.profit>=120);
 assert.equal((await admin('/owner/pricing')).data.rate,0.12);
 assert.equal((await c('/session')).data.supportUsername,'vvewrix');
 }finally{await f.close();}
});
