import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import sharp from 'sharp';
import {fixture} from './account-fixture.mjs';
test('wallet private receipts, atomic credit, duplicate transfer, rejection and channel separation',async()=>{
 const f=await fixture();try{
 const c=f.client(),other=f.client(),admin=f.client('telegram');await c('/access/demo','POST',{});await other('/access/demo','POST',{});await admin('/session');await admin('/demo-owner','POST',{key:'test-only-owner-key-123456789'});
 assert.equal((await admin('/wallet')).status,403);
 assert.equal((await c('/owner/wallet')).status,403);
 const create=async()=>{const r=await c('/wallet/requests','POST',{amount:10000,method:'test',requestKey:randomUUID()});assert.equal(r.status,201);return r.data.id;};
 const id=await create();const image=await sharp({create:{width:10,height:10,channels:3,background:'#fff'}}).png().toBuffer();
 assert.equal((await c('/wallet/requests/'+id+'/receipt','POST',Buffer.from('invalid'))).status,415);
 assert.equal((await c('/wallet/requests/'+id+'/receipt','POST',image)).status,200);
 assert.equal((await c('/wallet')).data.balance,0);
 assert.equal((await other('/receipts/'+id)).status,404);
 assert.equal((await c('/receipts/'+id)).status,200);
 assert.equal((await admin('/receipts/'+id)).status,200);
 const body={decision:'approved',reason:'Demo verification',operation:'DEMO-TRANSFER-1'};
 const results=await Promise.all([admin('/owner/wallet/'+id+'/review','POST',body),admin('/owner/wallet/'+id+'/review','POST',body)]);
 assert.deepEqual(results.map(r=>r.status),[200,200]);assert.equal((await c('/wallet')).data.balance,10000);
 const duplicate=await create();await c('/wallet/requests/'+duplicate+'/receipt','POST',image);
 assert.equal((await admin('/owner/wallet/'+duplicate+'/review','POST',body)).status,409);
 assert.equal((await admin('/owner/wallet/'+duplicate+'/review','POST',{decision:'rejected',reason:'Unreadable demo receipt'})).status,200);
 assert.equal((await c('/wallet')).data.requests.find(r=>r.id===duplicate).status,'rejected');
 assert.throws(()=>f.db.prepare('UPDATE wallet_ledger SET amount=1').run());
 const product=(await c('/products')).data.find(p=>p.stock>0);
 const webOrder=(await c('/orders','POST',{productId:product.id,amount:product.amount,requestKey:randomUUID()})).data;
 const telegramOrder=(await admin('/orders','POST',{productId:product.id,amount:product.amount,requestKey:randomUUID()})).data;
 assert.equal((await c('/wallet/pay','POST',{orderId:telegramOrder.id})).status,409);
 assert.equal((await admin('/wallet/pay','POST',{orderId:telegramOrder.id})).status,403);
 assert.equal((await c('/wallet/pay','POST',{orderId:webOrder.id})).status,200);
 assert.equal((await c('/wallet/pay','POST',{orderId:webOrder.id})).status,200);
 assert.equal((await c('/wallet')).data.balance,10000-product.amount);
 }finally{f.close();}
});
import {bankLink} from '../server/bank-methods.mjs';
test('DC exact decimal amount, immutable request link and isolated bank balance',async()=>{
 const methods=[{id:'dc',name:'DC City',funds:'bank',recipient:'TEST',details:'+992 000000000',link:'https://pay.dc.tj/?a=0000000000000000&s=10.03&c=&f1=133'}];
 for(const [amount,expected] of [[100,'1.00'],[1003,'10.03'],[12345,'123.45'],[10000000,'100000.00']])assert.equal(new URL(bankLink(methods[0],amount)).searchParams.get('s'),expected);
 assert.throws(()=>bankLink(methods[0],10.03));
 const f=await fixture({bankMethods:methods});try{
  const c=f.client(),admin=f.client('telegram');await c('/access/demo','POST',{});await admin('/session');await admin('/demo-owner','POST',{key:'test-only-owner-key-123456789'});
  assert.equal((await c('/wallet')).data.demo,false);
  const body={amount:1003,method:'dc',requestKey:randomUUID()},r=await c('/wallet/requests','POST',body);assert.equal(r.status,201);assert.equal(r.data.funds,'bank');assert.equal(new URL(r.data.bankLink).searchParams.get('s'),'10.03');
  const again=await c('/wallet/requests','POST',body);assert.equal(again.data.id,r.data.id);assert.equal((await c('/wallet/requests','POST',{...body,amount:1004})).status,409);
  const image=await sharp({create:{width:10,height:10,channels:3,background:'#fff'}}).png().toBuffer();await c('/wallet/requests/'+r.data.id+'/receipt','POST',image);
  const decision={decision:'approved',reason:'Fixture verification',operation:'TEST-BANK-ONLY-1'};assert.equal((await admin('/owner/wallet/'+r.data.id+'/review','POST',decision)).status,200);
  const wallet=(await c('/wallet')).data;assert.equal(wallet.balance,0);assert.equal(wallet.bankBalance,1003);
  const product=(await c('/products')).data.find(p=>p.stock>0);const order=(await c('/orders','POST',{productId:product.id,amount:product.amount,requestKey:randomUUID()})).data;
  assert.equal((await c('/wallet/pay','POST',{orderId:order.id})).status,409);
  assert.equal((await admin('/wallet')).status,403);
 }finally{f.close();}
});
