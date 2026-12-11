import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import {createApp} from '../server/app.mjs';
import {openDatabase} from '../server/database.mjs';
const bankMethods=[
 {id:'alif',name:'Alif Mobi',funds:'bank',details:'+992 000000000',recipient:'TEST ONLY',link:'https://app.adjust.com/18b07et6?adgroup=alifmobi&creative=120stran'},
 {id:'dc',name:'DC City',funds:'bank',details:'+992 000000000',recipient:'TEST ONLY',link:'https://pay.dc.tj/?a=0000000000000000&s=10.03&c=&f1=133'},
 {id:'mastercard',name:'Mastercard',funds:'bank',details:'0000 0000 0000 0000',recipient:'TEST ONLY',link:''}
];
const db=openDatabase(':memory:',true),server=createApp(db,{bankMethods}).listen(0,'127.0.0.1');await once(server,'listening');
const url=`http://localhost:${server.address().port}`,browser=await chromium.launch({channel:'msedge'});mkdirSync('screenshots/banks',{recursive:true});
try{
 for(const width of [320,390])for(const theme of ['light','dark']){
  const page=await browser.newPage({viewport:{width,height:844},colorScheme:theme});
  await page.addInitScript(theme=>{localStorage.setItem('dukoncha-theme',theme);navigator.clipboard.writeText=async value=>{window.copied=value;};},theme);
  await page.goto(url+'/web#wallet');await page.getByRole('button',{name:'Тестовый вход',exact:true}).click();
  await page.getByRole('button',{name:'DC City',exact:false}).waitFor();
  assert.equal(await page.locator('.bank-logo').count(),3);
  await page.getByRole('button',{name:'DC City',exact:false}).click();await page.getByLabel('Сумма в сомони').fill('123,45');
  if(width===390)await page.screenshot({path:`screenshots/banks/methods-${theme}.png`,fullPage:true});
  await page.getByRole('button',{name:'Показать реквизиты'}).click();
  const link=page.getByRole('link',{name:'Открыть DC City'});await link.waitFor();const target=new URL(await link.getAttribute('href'));assert.equal(target.searchParams.get('s'),'123.45');assert.equal(target.searchParams.get('a'),'0000000000000000');
  assert.equal(target.protocol,'https:');assert.equal(await link.getAttribute('target'),'_blank');
  await page.getByRole('button',{name:'Скопировать реквизиты'}).click();assert.equal(await page.evaluate(()=>window.copied),'+992000000000');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  if(width===390)await page.screenshot({path:`screenshots/banks/dc-${theme}.png`,fullPage:true});
  await page.goto(url+'/web#profile');await page.goto(url+'/web#wallet');await page.getByRole('button',{name:'Mastercard'}).click();await page.getByLabel('Сумма в сомони').fill('10');await page.getByRole('button',{name:'Показать реквизиты'}).click();await page.locator('.bank-details').waitFor();assert.equal(await page.getByRole('link',{name:/Открыть/}).count(),0);
  await page.goto(url+'/web#preferences');await page.getByRole('button',{name:'Тоҷикӣ'}).click();await page.goto(url+'/web#wallet');await page.getByRole('button',{name:'Alif Mobi'}).click();await page.getByLabel('Маблағ бо сомонӣ').fill('50');await page.getByRole('button',{name:'Нишон додани реквизитҳо'}).click();await page.getByRole('link',{name:'Кушодан Alif Mobi'}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  await page.close();
 }
 console.log('PASS bank UI 320/390 light/dark RU/TJ; supplied SVGs; DC amount; copy; Alif official link; Mastercard copy-only. External links not opened.');
}finally{await browser.close();server.close();db.close();}
