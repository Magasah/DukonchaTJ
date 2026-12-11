import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync} from 'node:fs';
import {chromium} from 'playwright';
import {createApp} from '../server/app.mjs';
import {openDatabase} from '../server/database.mjs';
const db=openDatabase(':memory:',true),server=createApp(db,{ownerKey:'navigation-test-owner-key-only'}).listen(0,'127.0.0.1');await once(server,'listening');
const url=`http://localhost:${server.address().port}`,browser=await chromium.launch({channel:'msedge'});mkdirSync('screenshots/navigation',{recursive:true});
try{
 for(const width of [320,390])for(const theme of ['light','dark'])for(const animation of ['on','off']){
  const page=await browser.newPage({viewport:{width,height:700},colorScheme:theme});
  await page.addInitScript(({theme,animation})=>{localStorage.setItem('dukoncha-theme',theme);localStorage.setItem('dukoncha-launch-animation',animation);window.launches=0;document.addEventListener('animationstart',e=>{if(e.animationName==='shop-opens')window.launches++;});},{theme,animation});
  await page.goto(url);await page.locator('.ticket').first().waitFor();await page.waitForTimeout(500);
  assert.equal(await page.evaluate(()=>window.launches),animation==='on'?1:0);
  assert.ok((await page.locator('.brand img').getAttribute('src')).includes(theme+'-theme'));
  assert.equal(await page.locator('.header-back').count(),0);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  await page.getByRole('button',{name:'Авто в играх',exact:true}).click();await page.evaluate(()=>scrollTo(0,150));await page.waitForTimeout(50);
  const position=await page.evaluate(()=>scrollY);const card=page.locator('.ticket').first();const href=await card.getAttribute('href');
  await card.click();await page.getByRole('link',{name:'Оформить тестовый заказ',exact:true}).click();await page.locator('.header-back').click();assert.equal(await page.evaluate(()=>location.hash),href);
  await page.locator('.header-back').click();await page.locator('.ticket').first().waitFor();await page.waitForTimeout(60);
  assert.equal(await page.getByRole('button',{name:'Авто в играх',exact:true}).getAttribute('aria-pressed'),'true');
  assert.ok(Math.abs(await page.evaluate(()=>scrollY)-position)<3);
  await page.goto(url+'/#preferences');await page.getByRole('switch',{name:'Анимация запуска',exact:true}).setChecked(false);await page.getByRole('button',{name:theme==='light'?'Тёмная':'Светлая',exact:true}).click();
  assert.equal(await page.evaluate(()=>window.launches),animation==='on'?1:0);
  if(width===390&&animation==='on')await page.screenshot({path:`screenshots/navigation/settings-${theme==='light'?'dark':'light'}.png`});
  await page.locator('.header-back').click();assert.equal(await page.evaluate(()=>location.hash),'#profile');await page.close();
 }
 const page=await browser.newPage({viewport:{width:390,height:700},reducedMotion:'reduce'});await page.goto(url+'/#product/1');await page.locator('.header-back').waitFor();assert.equal(await page.locator('.logo-reveal').evaluate(el=>getComputedStyle(el).animationName),'none');await page.locator('.header-back').click();assert.equal(await page.evaluate(()=>location.hash),'#shop');
 await page.goto(url+'/#preferences');await page.getByRole('switch',{name:'Анимация запуска',exact:true}).uncheck();await page.reload();assert.equal(await page.getByRole('switch',{name:'Анимация запуска',exact:true}).isChecked(),false);
 await page.evaluate(async()=>{await fetch('/api/demo-owner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:'navigation-test-owner-key-only'})});});await page.goto(url+'/#owner');await page.reload();
 const editor=page.locator('.owner-panel').first();await editor.locator('summary').click();await editor.locator('input[name=nameRu]').fill('Unsaved draft');
 page.once('dialog',d=>d.dismiss());await editor.getByRole('button',{name:'Закрыть',exact:true}).click();assert.equal(await editor.getAttribute('open'),'');
 page.once('dialog',d=>d.accept());await editor.getByRole('button',{name:'Закрыть',exact:true}).click();assert.equal(await editor.getAttribute('open'),null);assert.equal(await editor.locator('summary').evaluate(el=>el===document.activeElement),true);
 await page.goto(url+'/#review');await page.locator('.header-back').click();assert.equal(await page.evaluate(()=>location.hash),'#owner');
 const blocked=await browser.newPage();await blocked.addInitScript(()=>{Object.defineProperty(window,'localStorage',{get(){throw Error('Storage unavailable');}});});await blocked.goto(url);await blocked.locator('.ticket').first().waitFor();
 const native=await browser.newPage();await native.addInitScript(()=>{window.launches=0;window.callbacks=[];window.handlers={};window.Telegram={WebApp:{colorScheme:'dark',ready(){window.readyAt=performance.now();},onEvent:(n,fn)=>window.handlers[n]=fn,offEvent:()=>{},BackButton:{show(){},hide(){},onClick(fn){window.callbacks.push(fn);},offClick(fn){window.callbacks=window.callbacks.filter(v=>v!==fn);}}}};document.addEventListener('animationstart',e=>{if(e.animationName==='shop-opens')window.launches++;});});await native.goto(url+'/#product/1');await native.locator('h1').waitFor();assert.equal(await native.locator('.header-back').count(),0);assert.equal(await native.evaluate(()=>window.callbacks.length),1);await native.evaluate(()=>window.callbacks[0]());await native.locator('.ticket').first().waitFor();await native.goto(url+'/#preferences');await native.getByRole('button',{name:'Как в Telegram',exact:true}).click();await native.evaluate(()=>{window.Telegram.WebApp.colorScheme='light';window.handlers.themeChanged();});await native.waitForFunction(()=>document.querySelector('.brand img').src.includes('light-theme'));assert.equal(await native.evaluate(()=>window.callbacks.length),1);assert.ok(await native.evaluate(()=>window.readyAt>0));
 console.log('PASS launch 320/390, themes, on/off/reduced/storage failure; direct links, checkout/product/filter/scroll, native single listener, dirty-panel cancel/close/focus.');
}finally{await browser.close();server.close();db.close();}
