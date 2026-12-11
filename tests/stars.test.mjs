import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/database.mjs';
import {starsTest} from '../server/stars.mjs';
test('test Stars validates payer, currency, amount and charge replay',()=>{const db=openDatabase(':memory:',true);try{
 const product=db.prepare('SELECT * FROM products LIMIT 1').get();
 const order=db.prepare("INSERT INTO orders(buyer,productId,nameRu,nameTj,amount,createdAt,requestKey) VALUES('telegram:7734811816',?,'Demo','Demo',100,?,'stars-test') RETURNING id").get(product.id,new Date().toISOString());
 const stars=starsTest(db),intent=stars.create(order.id,'telegram:7734811816',10);
 assert.equal(stars.preCheckout({id:'checkout-1',from:{id:7734811816},invoice_payload:intent.id,total_amount:10,currency:'XTR'}),true);
 assert.equal(stars.preCheckout({id:'checkout-2',from:{id:7734811816},invoice_payload:intent.id,total_amount:10,currency:'XTR'}),false);
 const payment={message:{from:{id:7734811816},successful_payment:{invoice_payload:intent.id,total_amount:10,currency:'XTR',telegram_payment_charge_id:'fixture-charge'}}};
 for(const patch of [{currency:'TJS'},{total_amount:100}])assert.throws(()=>stars.successful({message:{...payment.message,successful_payment:{...payment.message.successful_payment,...patch}}}));
 assert.throws(()=>stars.successful({message:{...payment.message,from:{id:2}}}));
 assert.equal(stars.successful(payment).replay,false);assert.equal(stars.successful(payment).replay,true);
 assert.throws(()=>stars.create(order.id,'web-demo:test',10));
 assert.equal(db.prepare('SELECT count(*) n FROM stars_payments WHERE paidAt IS NOT NULL').get().n,1);
 }finally{db.close();}});
import {testBotAPI} from '../server/stars-test-transport.mjs';
test('Stars transport is pinned to isolated test Bot API',async()=>{
 let calls=0;
 const call=testBotAPI('fixture-not-a-real-token',async(url)=>{calls++;assert.ok(url.includes('/test/createInvoiceLink'));return {ok:true,json:async()=>({ok:true,result:'https://t.me/test-invoice'})};});
 assert.equal(await call('createInvoiceLink',{currency:'XTR'}),'https://t.me/test-invoice');
 await assert.rejects(()=>call('transfer',{}));assert.equal(calls,1);
});
