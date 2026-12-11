import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import {createApp} from '../server/app.mjs';
import {openDatabase} from '../server/database.mjs';
const db=openDatabase(':memory:',true),server=createApp(db,{ownerKey:'services-browser-owner-key'}).listen(0,'127.0.0.1');await once(server,'listening');
const url=`http://localhost:${server.address().port}`,browser=await chromium.launch({channel:'msedge'});mkdirSync('screenshots/services',{recursive:true});
const errors=[];
try{
 const buyer=await browser.newPage({viewport:{width:390,height:844}});buyer.on('pageerror',e=>errors.push(e.message));
 await buyer.goto(url+'/web#profile');await buyer.getByRole('button',{name:'Тестовый вход',exact:true}).click();
 for(const [width,height] of [[320,844],[390,844],[430,844],[844,390],[1280,900]]){
  await buyer.setViewportSize({width,height});
  for(const [theme,label] of [['light','Светлая'],['dark','Тёмная']]){
   await buyer.goto(url+'/web#preferences');await buyer.getByRole('button',{name:label,exact:true}).click();
   for(const route of ['steam','premium','stars']){
    await buyer.goto(url+'/web#'+route);await buyer.locator('.service-screen').waitFor();assert.equal(await buyer.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.ok(await buyer.locator('.service-presets .button').evaluateAll(items=>items.every(el=>el.offsetHeight>=44)));
    await buyer.locator('.package-trigger').click();await buyer.getByRole('dialog').waitFor();
    assert.equal(await buyer.locator('.package-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth),true);
    assert.ok(await buyer.locator('.package-option').evaluateAll(items=>items.every(el=>el.offsetHeight>=44)));
    if(width===390)await buyer.screenshot({path:`screenshots/services/${route}-picker-${theme}.png`});
    await buyer.keyboard.press('Escape');assert.equal(await buyer.locator('.package-trigger').evaluate(el=>el===document.activeElement),true);
    if(width===390)await buyer.screenshot({path:`screenshots/services/${route}-${theme}.png`,fullPage:true});
   }
  }
 }
 await buyer.setViewportSize({width:390,height:844});await buyer.goto(url+'/web#preferences');await buyer.getByRole('button',{name:'USD Доллары'}).click();await buyer.reload();await buyer.getByRole('button',{name:'USD Доллары'}).waitFor();assert.equal(await buyer.getByRole('button',{name:'USD Доллары'}).getAttribute('aria-pressed'),'true');
 await buyer.goto(url+'/web#shop');await buyer.locator('.ticket .money').first().waitFor();assert.ok((await buyer.locator('.ticket .money').first().textContent()).includes('USD'));
 await buyer.goto(url+'/web#preferences');await buyer.getByRole('button',{name:'RUB Рубли'}).click();await buyer.getByRole('button',{name:'Тоҷикӣ',exact:true}).click();await buyer.goto(url+'/web#stars');await buyer.getByRole('button',{name:/Шумораи Stars/}).click();await buyer.getByRole('dialog').getByRole('button',{name:/200 Stars/}).click();await buyer.getByLabel('Telegram username').fill('@example_user');await buyer.getByRole('button',{name:'Фиристодани дархост'}).click();await buyer.locator('.service-quote').waitFor();
 const orderHash=await buyer.evaluate(()=>location.hash);const order=db.prepare("SELECT * FROM orders WHERE serviceKind='stars'").get();assert.equal(order.units,200);
 await buyer.goto(url+'/web#preferences');await buyer.getByRole('button',{name:'Русский',exact:true}).click();await buyer.getByRole('button',{name:'TJS Сомони'}).click();
 await buyer.goto(url+'/web#wallet');await buyer.getByLabel('Сумма в сомони').fill('100');await buyer.getByRole('button',{name:'Показать реквизиты'}).click();await buyer.getByLabel('Чек (PNG, JPEG, WebP, до 3 МБ)').setInputFiles('src/assets/thumbnails/music.webp');await buyer.locator('.file-symbol img').waitFor();await buyer.screenshot({path:'screenshots/services/file-picker.png',fullPage:true});
 const admin=await browser.newPage({viewport:{width:1280,height:900}});await admin.goto(url);await admin.locator('.ticket').first().waitFor();await admin.evaluate(async()=>{await fetch('/api/demo-owner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:'services-browser-owner-key'})});});await admin.goto(url+'/#owner');await admin.reload();
 await admin.getByLabel('Курс: TJS за 1 RUB',{exact:true}).fill('0.12');await admin.getByLabel('Комиссия закупки, %',{exact:true}).fill('2');await admin.getByRole('button',{name:'Сохранить тарифы',exact:true}).click();
 await admin.waitForFunction(async()=>{const r=await fetch('/api/owner/pricing');return (await r.json()).rate===0.12;});await admin.reload();assert.equal(await admin.getByLabel('Курс: TJS за 1 RUB',{exact:true}).inputValue(),'0.12');await admin.locator('.pricing-settings').screenshot({path:'screenshots/services/pricing-settings.png'});
 await buyer.goto(url+'/web#stars');await buyer.getByRole('button',{name:/Количество Stars/}).click();await buyer.getByRole('dialog').getByRole('button',{name:/100 Stars/}).click();assert.equal(await buyer.locator('.package-list').count(),0);await buyer.locator('.package-total').getByText('22,82',{exact:true}).waitFor();
 await buyer.goto(url+'/web#help');assert.ok(await buyer.getByRole('link',{name:/vvewrix/}).count());
 const card=admin.locator('.order-slip').filter({hasText:'example_user'});await card.getByLabel('Себестоимость всего заказа, TJS').fill('100');await card.getByLabel('Комиссия с платежа, %').fill('5');await card.getByLabel('Наценка к себестоимости, %').fill('10');await card.getByRole('button',{name:'Рассчитать и отправить цену'}).click();await admin.getByText('Сохранено',{exact:true}).waitFor();
 await admin.screenshot({path:'screenshots/services/owner-quote.png',fullPage:true});
 await buyer.goto(url+'/web'+orderHash);await buyer.getByRole('button',{name:'Подтвердить цену'}).click();await buyer.getByRole('button',{name:'Оплатить балансом сайта'}).waitFor();
 // Isolated fixture credit. No banking network or real customer database is used.
 db.prepare("INSERT INTO wallet_requests(id,buyer,amount,method,details,status,createdAt,requestKey,funds) VALUES('service-fixture',?,50000,'test','TEST ONLY','approved',?,'fixture-funding','bank')").run(order.buyer,new Date().toISOString());db.prepare("INSERT INTO wallet_ledger(buyer,amount,requestId,createdAt,funds) VALUES(?,50000,'service-fixture',?,'bank')").run(order.buyer,new Date().toISOString());
 await buyer.getByRole('button',{name:'Оплатить балансом сайта'}).click();await buyer.getByText('Оплачено балансом сайта',{exact:true}).waitFor();
 await admin.reload();await card.locator('select[name=status]').selectOption('closed');await card.getByRole('button',{name:'Сохранить',exact:true}).click();
 await buyer.bringToFront();await buyer.getByText('Выполнен',{exact:true}).waitFor({timeout:20000});await buyer.getByRole('button',{name:'Оставить отзыв'}).click();await buyer.getByRole('button',{name:'Оценка 5',exact:true}).click();await buyer.getByLabel('Ваш отзыв').fill('Тестовый отзыв — выполнено вручную.');await buyer.getByRole('button',{name:'Отправить отзыв'}).click();await buyer.getByText('Спасибо за отзыв · 5/5').waitFor();await buyer.reload();await buyer.getByText('Спасибо за отзыв · 5/5').waitFor();await buyer.screenshot({path:'screenshots/services/completed-review.png',fullPage:true});
 assert.equal(db.prepare('SELECT count(*) n FROM order_reviews').get().n,1);assert.deepEqual(errors,[]);
 console.log('PASS services responsive themes/RU/TJ, currency persistence, custom file picker, request→owner quote→accept→fixture payment→owner done→buyer polling→review persistence.');
}finally{await browser.close();server.close();db.close();}
