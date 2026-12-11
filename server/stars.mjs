import {randomUUID} from 'node:crypto';
import {transaction} from './database.mjs';
// Test adapter only. No bot credentials, webhook or live payment transport are enabled.
export function starsTest(db){
 return {
  create(orderId,buyer,amount){
   if(!buyer.startsWith('telegram:') || !Number.isSafeInteger(amount) || amount<=0) throw Error('Invalid Stars order');
   const order=db.prepare('SELECT * FROM orders WHERE id=? AND buyer=?').get(orderId,buyer);
   if(!order || order.channel!=='telegram' || order.status==='cancelled') throw Error('Invalid Stars order');
   const existing=db.prepare('SELECT * FROM stars_payments WHERE orderId=?').get(orderId);
   if(existing){if(existing.amount!==amount) throw Error('Price changed');return existing;}
   return db.prepare("INSERT INTO stars_payments(id,orderId,buyer,amount,currency,test) VALUES(?,?,?,?,'XTR',1) RETURNING *").get(randomUUID(),orderId,buyer,amount);
  },
  preCheckout(query){return transaction(db,()=>{
   const row=db.prepare('SELECT * FROM stars_payments WHERE id=?').get(query?.invoice_payload || '');
   if(!row || !Number.isSafeInteger(query?.from?.id) || row.buyer!=='telegram:'+query.from.id || query.currency!=='XTR' || query.total_amount!==row.amount || typeof query.id!=='string' || !query.id || row.paidAt)return false;
   if(row.precheckout)return row.precheckout===query.id;
   db.prepare('UPDATE stars_payments SET precheckout=? WHERE id=?').run(query.id,row.id);return true;
  })},
  successful(update){return transaction(db,()=>{
   const p=update?.message?.successful_payment,from=update?.message?.from;
   if(!p || !Number.isSafeInteger(from?.id) || !p.telegram_payment_charge_id || typeof p.telegram_payment_charge_id!=='string') throw Error('Invalid payment');
   const intent=db.prepare('SELECT * FROM stars_payments WHERE id=?').get(p.invoice_payload);
   if(!intent || !intent.precheckout || intent.buyer!=='telegram:'+from.id || p.currency!=='XTR' || p.total_amount!==intent.amount) throw Error('Payment mismatch');
   if(intent.charge){if(intent.charge!==p.telegram_payment_charge_id) throw Error('Duplicate charge');return {paid:true,replay:true};}
   const order=db.prepare('SELECT status FROM orders WHERE id=?').get(intent.orderId);
   if(order.status==='cancelled') throw Error('Cancelled order');
   db.prepare('UPDATE stars_payments SET charge=?,paidAt=? WHERE id=?').run(p.telegram_payment_charge_id,new Date().toISOString(),intent.id);
   return {paid:true,replay:false};
  })}
 };
}
