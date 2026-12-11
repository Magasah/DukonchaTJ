import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import sharp from 'sharp';
import {createApp} from '../server/app.mjs';
import {openDatabase} from '../server/database.mjs';
const db=openDatabase(':memory:',true),server=createApp(db,{ownerKey:'browser-test-owner-only-123456',support:'dukoncha_example'}).listen(0,'127.0.0.1');await once(server,'listening');
const url=`http://localhost:${server.address().port}`,browser=await chromium.launch({channel:'msedge'});mkdirSync('screenshots/accounts',{recursive:true});
const errors=[];
try{
 const context=await browser.newContext({viewport:{width:390,height:844}}),page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.goto(url+'/web#profile');await page.getByRole('button',{name:'Тестовый вход',exact:true}).click();await page.getByRole('heading',{name:'Профиль',exact:true}).waitFor();
 const cdp=await context.newCDPSession(page);await cdp.send('WebAuthn.enable');const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await page.getByRole('link',{name:'Безопасность',exact:true}).click();
 for(const name of ['Laptop test','Backup test']){
  await page.getByLabel('Название ключа').fill(name);await page.getByRole('button',{name:'Добавить ключ доступа',exact:true}).click();await page.getByText(name,{exact:true}).waitFor();
  if(name==='Laptop test'){await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId});await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});}
 }
 await page.getByRole('button',{name:'Удалить',exact:true}).first().click();await page.getByRole('button',{name:'Подтвердить удаление',exact:true}).click();await page.getByText('Laptop test',{exact:true}).waitFor({state:'hidden'});
 await page.getByRole('button',{name:'Удалить',exact:true}).click();await page.getByRole('button',{name:'Подтвердить удаление',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(db.prepare('SELECT count(*) n FROM passkeys').get().n,1);
 await page.goto(url+'/web#profile');await page.getByRole('button',{name:'Выйти из локальной сессии',exact:true}).click();await page.getByRole('button',{name:'Выйти из локальной сессии',exact:true}).click();await page.getByRole('button',{name:'Войти с ключом доступа',exact:true}).click();await page.getByRole('heading',{name:'Витрина',exact:true}).waitFor();assert.equal(db.prepare('SELECT count(*) n FROM profiles').get().n,1);
 for(const [width,height] of [[320,844],[390,844],[430,844],[844,360],[1280,900]]){
  await page.setViewportSize({width,height});await page.goto(url+'/web#profile');await page.getByRole('link',{name:'Кошелёк',exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
 }
 await page.setViewportSize({width:390,height:844});
 for(const [theme,label] of [['light','Светлая'],['dark','Тёмная']]){
  await page.goto(url+'/web#preferences');await page.getByRole('button',{name:label,exact:true}).click();await page.goto(url+'/web#profile');await page.getByRole('link',{name:'Кошелёк',exact:true}).waitFor();await page.screenshot({path:`screenshots/accounts/profile-${theme}.png`});
 }
 await page.goto(url+'/web#wallet');await page.getByLabel('Сумма в сомони').fill('100');await page.getByRole('button',{name:'Показать реквизиты'}).click();
 const receipt=await sharp(Buffer.from('<svg width="500" height="250"><rect width="500" height="250" fill="white"/><text x="25" y="80" font-size="30">DEMO RECEIPT</text><text x="25" y="140" font-size="22">NOT A BANK TRANSACTION</text></svg>')).png().toBuffer();
 await page.getByLabel('Чек (PNG, JPEG, WebP, до 3 МБ)').setInputFiles({name:'demo.png',mimeType:'image/png',buffer:receipt});await page.getByRole('button',{name:'Отправить на проверку'}).click();await page.getByText(/100 TJS · На проверке/).waitFor();
 const admin=await browser.newPage({viewport:{width:390,height:844}});await admin.goto(url);await admin.locator('.ticket').first().waitFor();await admin.evaluate(async()=>{await fetch('/api/demo-owner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:'browser-test-owner-only-123456'})});});await admin.goto(url+'/#review');await admin.reload();
 await admin.getByLabel('Уникальный номер операции').fill('DEMO-TEST-001');await admin.getByLabel('Причина решения').fill('Проверка тестового сценария');await admin.getByLabel('Я сверил поступление (демо)').check();await admin.getByRole('button',{name:'Посмотреть чек'}).click();await admin.locator('.private-receipt').waitFor();await admin.screenshot({path:'screenshots/accounts/admin-review-light.png',fullPage:true});await admin.goto(url+'/#preferences');await admin.getByRole('button',{name:'Тёмная',exact:true}).click();await admin.goto(url+'/#review');await admin.getByLabel('Уникальный номер операции').fill('DEMO-TEST-001');await admin.getByLabel('Причина решения').fill('Проверка тестового сценария');await admin.getByLabel('Я сверил поступление (демо)').check();await admin.screenshot({path:'screenshots/accounts/admin-review-dark.png',fullPage:true});await admin.getByRole('button',{name:'Зачислить',exact:true}).click();await admin.getByText(/100 TJS · Зачислено/).waitFor();
 await page.reload();await page.getByRole('heading',{name:'Тестовый баланс: 100 TJS'}).waitFor();
 await page.goto(url+'/web');await page.locator('.ticket').first().click();await page.getByRole('link',{name:'Оформить тестовый заказ'}).click();await page.getByRole('button',{name:'Создать тестовый заказ'}).click();await page.locator('.order-slip').first().click();await page.getByRole('button',{name:'Оплатить тестовым балансом'}).click();await page.getByText('Оплачено тестовым балансом сайта').waitFor();await page.reload();await page.getByText('Оплачено тестовым балансом сайта').waitFor();
 const orderHash=await page.evaluate(()=>location.hash);
 for(const [theme,label] of [['light','Светлая'],['dark','Тёмная']]){await page.goto(url+'/web#preferences');await page.getByRole('button',{name:label,exact:true}).click();await page.goto(url+'/web'+orderHash);await page.getByText('Оплачено тестовым балансом сайта').waitFor();await page.screenshot({path:`screenshots/accounts/order-${theme}.png`,fullPage:true});}
 assert.deepEqual(errors,[]);console.log('PASS virtual passkey registration, backup removal, last-key protection, logout/login; profile viewports; receipt review; web purchase persistence; screenshots. No real Telegram or Google tested.');
}finally{await browser.close();server.close();db.close();}
