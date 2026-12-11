import assert from 'node:assert/strict';
import {createApp} from '../server/app.mjs';
import {openDatabase} from '../server/database.mjs';
import {chromium} from 'playwright';
const db=openDatabase(':memory:',true);
const server=createApp(db).listen(4181,'127.0.0.1');
const browser=await chromium.launch({channel:'msedge'});
try {
 for(const [width,height] of [[320,844],[390,844],[430,844],[844,360],[1280,900]]){
  const page=await browser.newPage({viewport:{width,height},colorScheme:'light'});
  await page.goto('http://127.0.0.1:4181/#preferences');
  for(const language of ['Тоҷикӣ','Русский']){
   await page.getByRole('button',{name:language,exact:true}).click();
   assert.equal(await page.locator('html').getAttribute('lang'),language==='Русский'?'ru':'tg');
   for(const [name,expected] of (language==='Русский' ? [['Тёмная','dark'],['Светлая','light'],['Как в Telegram','light']] : [['Торик','dark'],['Равшан','light'],['Мисли Telegram','light']])){
    await page.getByRole('button',{name,exact:true}).click();
    await page.reload();
    await page.getByRole('button',{name,exact:true}).waitFor();
    assert.equal(await page.locator('html').getAttribute('data-theme'),expected);
    assert.equal(await page.getByRole('button',{name,exact:true}).getAttribute('aria-pressed'),'true');
   }
  }
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth));
  assert.ok(await page.locator('.preference-group button').evaluateAll(items=>items.every(el=>el.offsetHeight>=44&&el.scrollWidth<=el.clientWidth+2)));
  await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));
  assert.ok(await page.locator('.theme-choices').evaluate(el=>el.getBoundingClientRect().bottom<document.querySelector('nav').getBoundingClientRect().top));
  await page.emulateMedia({colorScheme:'dark'});
  await page.waitForFunction(()=>document.documentElement.dataset.theme==='dark');
  if(width===390){
   for(const [label,theme] of [['Светлая','light'],['Тёмная','dark']]){
    await page.getByRole('button',{name:label,exact:true}).click();
    await page.evaluate(()=>scrollTo(0,0));
    await page.screenshot({path:'screenshots/settings/after-'+theme+'.png'});
   }
  }
  await page.close();
 }
 const page=await browser.newPage();
 await page.addInitScript(()=>{
  window.handlers={};
  window.Telegram={WebApp:{colorScheme:'dark',onEvent:(name,cb)=>window.handlers[name]=cb,offEvent:()=>{},
   setHeaderColor:c=>window.header=c,setBackgroundColor:()=>{},isVersionAtLeast:()=>true}};
 });
 await page.goto('http://127.0.0.1:4181/#preferences');
 await page.getByRole('heading',{name:'Язык и оформление'}).waitFor();
 assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 await page.evaluate(()=>{window.Telegram.WebApp.colorScheme='light';window.handlers.themeChanged();});
 await page.waitForFunction(()=>document.documentElement.dataset.theme==='light');
 await page.getByRole('button',{name:'Тёмная',exact:true}).click();
 await page.evaluate(()=>window.handlers.themeChanged());
 assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 assert.equal(await page.evaluate(()=>window.header),'#101923');
 await page.route('**/assets/index-*.js',r=>r.abort());
 await page.reload();
 assert.equal(await page.locator('html').getAttribute('data-theme'),'dark');
 console.log('PASS settings: five viewports, both languages, three modes, reload, system and Telegram changes, manual override and pre-React theme');
} finally {await browser.close();server.close();db.close();}
