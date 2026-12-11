// Explicit manual test harness. Never reads .env or TELEGRAM_BOT_TOKEN.
import {fileURLToPath} from 'node:url';
import {mkdirSync} from 'node:fs';
import {openDatabase} from './database.mjs';
import {createApp} from './app.mjs';
import {starsTest} from './stars.mjs';
import {testBotAPI} from './stars-test-transport.mjs';
import {startReply} from './bot.mjs';
const token=process.env.TELEGRAM_TEST_BOT_TOKEN,ownerId=process.env.TELEGRAM_OWNER_ID,url=process.env.TEST_MINI_APP_URL;
if(!token||!ownerId||!url||!/^https?:\/\//.test(url))throw Error('Configure the separate Telegram test environment first.');
mkdirSync(new URL('../data/',import.meta.url),{recursive:true});
const db=openDatabase(fileURLToPath(new URL('../data/stars-test.sqlite',import.meta.url)),true);
const call=testBotAPI(token),payments=starsTest(db);
db.exec('CREATE TABLE IF NOT EXISTS test_poll_offset(id INTEGER PRIMARY KEY CHECK(id=1),value INTEGER NOT NULL) STRICT; INSERT OR IGNORE INTO test_poll_offset VALUES(1,0)');
createApp(db,{token,ownerId,production:false,starsInvoice:body=>call('createInvoiceLink',body)}).listen(4174,'127.0.0.1');
console.log('Dukoncha isolated Telegram test adapter on localhost:4174');
while(true){
 try{
  const offset=db.prepare('SELECT value FROM test_poll_offset WHERE id=1').get().value;
  const updates=await call('getUpdates',{offset,timeout:25,allowed_updates:['message','pre_checkout_query']});
  for(const update of updates){
   if(update.pre_checkout_query){const ok=payments.preCheckout(update.pre_checkout_query);await call('answerPreCheckoutQuery',{pre_checkout_query_id:update.pre_checkout_query.id,ok,...(!ok?{error_message:'Test order unavailable'}:{})});}
   if(update.message?.successful_payment){try{payments.successful(update);}catch{console.error('Test payment rejected by validation');}}
   const reply=startReply(update.message,url);if(reply)await call('sendMessage',reply);
   db.prepare('UPDATE test_poll_offset SET value=? WHERE id=1').run(update.update_id+1);
  }
 }catch{console.error('Test environment unavailable. Retrying.');await new Promise(resolve=>setTimeout(resolve,5000));}
}
