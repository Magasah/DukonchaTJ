import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { createApp } from '../server/app.mjs';
import { openDatabase } from '../server/database.mjs';

const ownerKey = 'browser-test-only-owner-key';
const db = openDatabase(':memory:', true);
const server = createApp(db, { ownerKey, support: 'dukoncha_example' }).listen(0, '127.0.0.1');
await once(server, 'listening');
const url = `http://127.0.0.1:${server.address().port}`;
let browser;
const errors = [];
const mobile = (width, height = 844) => ({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, colorScheme: 'light' });

async function visit(page, hash = '') {
  page.setDefaultTimeout(6500);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url + '/' + hash);
}

async function assertFits(page, flow = false) {
  const sizes = await page.evaluate(() => {
    const nav = document.querySelector('nav');
    const style = getComputedStyle(nav);
    return {
      width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      footer: nav.getBoundingClientRect().bottom, bottom: parseFloat(style.bottom),
      position: style.position, height: innerHeight,
    };
  });
  assert.equal(sizes.scrollWidth, sizes.width);
  assert.equal(sizes.position, flow ? 'static' : 'fixed');
  if (!flow) assert.equal(Math.round(sizes.footer), sizes.height - sizes.bottom);
}

async function selectTheme(page, label) {
  const hash = await page.evaluate(() => location.hash);
  await page.goto(url+'/#preferences');
  await page.getByRole('button',{name:label,exact:true}).click();
  await page.goto(url+'/'+hash);
  await page.locator('main h1').waitFor();
}

async function capture(page, file) {
  await page.evaluate(() => Promise.all(Array.from(document.images)
    .filter((img) => img.getBoundingClientRect().top < innerHeight).map((img) => img.decode())));
  await page.screenshot({ path: 'screenshots/stage3/' + file + '-light.png', animations: 'disabled' });
  const originalTheme = await page.locator('html').getAttribute('data-theme');
  await page.evaluate(() => { document.documentElement.dataset.theme='dark'; document.documentElement.style.backgroundColor='#101923'; });
  await page.screenshot({ path: 'screenshots/stage3/' + file + '-dark.png', animations: 'disabled' });
  await page.evaluate(theme => { document.documentElement.dataset.theme=theme; document.documentElement.style.backgroundColor=theme==='dark'?'#101923':'#F6F3ED'; }, originalTheme);
}

try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge', headless: true });
  mkdirSync('screenshots/stage3', { recursive: true });
  for (const width of [320, 360, 390, 430]) {
    const page = await browser.newPage(mobile(width));
    await visit(page);
    await page.locator('.ticket').first().waitFor();
    assert.equal(await page.locator('.ticket').count(), 6);
    assert.equal(await page.locator('.ticket img[loading="lazy"]').count(), 5);
    assert.ok(await page.locator('.categories .button').evaluateAll((items) =>
      items.every((item) => item.offsetHeight >= 44 && item.offsetWidth >= 44)));
    if (width === 320) {
      const longLabelFits = await page.locator('.ticket').first().evaluate((ticket) => {
        const title = ticket.querySelector('.ticket-title');
        const amount = ticket.querySelector('.money strong');
        const currency = ticket.querySelector('.money > span');
        const original = [title.textContent, amount.textContent];
        title.textContent = 'ДлинноеНазваниеТовара'.repeat(5);
        amount.textContent = '1\u00a0000\u00a0000';
        const fits = title.getBoundingClientRect().right <= amount.getBoundingClientRect().left &&
          currency.getBoundingClientRect().top <= amount.getBoundingClientRect().bottom &&
          currency.getBoundingClientRect().right <= ticket.getBoundingClientRect().right;
        [title.textContent, amount.textContent] = original;
        return fits;
      });
      assert.equal(longLabelFits, true);
    }
    await assertFits(page);
    await page.getByRole('link',{name:'Профиль',exact:true}).click();
    await page.getByText('Тестовый профиль').waitFor();
    await assertFits(page);
    await page.getByRole('link',{name:'Язык и оформление',exact:true}).click();
    await page.getByRole('button',{name:'Тёмная',exact:true}).click();
    await page.getByRole('button',{name:'Как в Telegram',exact:true}).click();
    await page.getByRole('button',{name:'Тоҷикӣ',exact:true}).click();
    await page.getByRole('link',{name:'Витрина',exact:true}).click();
    await page.getByRole('button', { name: 'Мошинҳо дар бозиҳо' }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Мошинҳо дар бозиҳо' }).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'tg');
    await assertFits(page);
    await selectTheme(page,'Торик');
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
    await page.evaluate(() => {
      const root = document.documentElement;
      root.style.setProperty('--tg-safe-area-inset-top', '20px');
      root.style.setProperty('--tg-content-safe-area-inset-top', '16px');
      root.style.setProperty('--tg-safe-area-inset-bottom', '24px');
      root.style.setProperty('--tg-content-safe-area-inset-bottom', '8px');
      root.style.setProperty('--tg-safe-area-inset-left', '7px');
      root.style.setProperty('--tg-content-safe-area-inset-right', '7px');
      root.style.setProperty('--tg-viewport-stable-height', (innerHeight - 60) + 'px');
    });
    assert.equal(await page.locator('header').evaluate((el) => getComputedStyle(el).paddingTop), '46px');
    assert.equal(await page.locator('nav').evaluate((el) => getComputedStyle(el).bottom), '101px');
    await assertFits(page);
    await page.getByRole('button', { name: 'Мошинҳо дар бозиҳо' }).click();
    assert.equal(await page.locator('.ticket').count(), 2);
    await page.getByRole('link', { name: /Седани шаҳрӣ/ }).click();
    await page.getByRole('heading', { name: 'Седани шаҳрӣ' }).waitFor();
    await assertFits(page);
    const primary = page.getByRole('link', { name: 'Фармоиши санҷишӣ додан' });
    const action = await primary.boundingBox();
    const dock = await page.locator('nav').boundingBox();
    assert.ok(action.height >= 48 && action.height <= 52);
    assert.ok(action.y + action.height < dock.y);
    await primary.click();
    await page.getByRole('heading', { name: 'Санҷиши фармоиш' }).waitFor();
    await assertFits(page);
    await page.getByRole('link', { name: 'Фармоишҳо', exact: true }).click();
    await page.getByText('Ҳоло фармоиш нест').waitFor();
    await assertFits(page);
    await page.close();
    console.log(`PASS ${width}px · RU/TJ, 44px categories, dark mode, stable Telegram viewport and safe-area emulation`);
  }

  for (const [width, height] of [[844, 360], [800, 1024], [1280, 900]]) {
    const page = await browser.newPage(width < 1000 ? mobile(width, height) : { viewport: { width, height } });
    await visit(page);
    await page.locator('.ticket').first().waitFor();
    await assertFits(page, height === 360);
    const grid = await page.locator('.tickets').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.equal(grid, 2);
    await page.getByRole('link', { name: /Городской седан/ }).click();
    const mainAction = page.getByRole('link', { name: 'Оформить тестовый заказ' });
    await mainAction.scrollIntoViewIfNeeded();
    const action = await mainAction.boundingBox();
    const dock = await page.locator('nav').boundingBox();
    assert.ok(action.y >= 0 && action.y + action.height < dock.y);
    await assertFits(page, height === 360);
    const columns = await page.locator('.product-layout').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
    assert.equal(columns, 2);
    await page.close();
    console.log(`PASS ${width}×${height} · two columns and dock clear of the product action`);
  }

  const telegramPage = await browser.newPage({ ...mobile(390), reducedMotion: 'reduce' });
  await telegramPage.addInitScript(() => {
    window.Telegram = { WebApp: { colorScheme: 'light', BackButton: {
      show() { window.nativeBackVisible = true; },
      hide() { window.nativeBackVisible = false; },
      onClick(callback) { window.nativeBack = callback; },
      offClick() { delete window.nativeBack; },
    } } };
  });
  await visit(telegramPage);
  const keyboardSearch = telegramPage.getByRole('searchbox');
  await keyboardSearch.focus();
  await telegramPage.evaluate(() => {
    const viewport = window.visualViewport;
    const height = viewport.height;
    Object.defineProperty(viewport, 'height', { configurable: true, get: () => height - 270 });
    viewport.dispatchEvent(new Event('resize'));
  });
  await telegramPage.waitForFunction(() => document.documentElement.hasAttribute('data-keyboard'));
  assert.equal(await telegramPage.locator('nav').evaluate((el) => getComputedStyle(el).position), 'static');
  await keyboardSearch.blur();
  await telegramPage.waitForFunction(() => !document.documentElement.hasAttribute('data-keyboard'));
  await telegramPage.getByRole('link', { name: /Городской седан/ }).click();
  await telegramPage.waitForFunction(() => window.nativeBackVisible);
  assert.equal(await telegramPage.getByRole('link', { name: 'Оформить тестовый заказ' })
    .evaluate((el) => getComputedStyle(el).transitionDuration), '0s');
  await telegramPage.evaluate(() => window.nativeBack());
  await telegramPage.getByRole('heading', { name: 'Витрина' }).waitFor();
  await telegramPage.waitForFunction(() => !window.nativeBackVisible);
  await telegramPage.close();
  console.log('PASS simulated Telegram BackButton and keyboard, plus reduced motion');

  const legacy = await browser.newPage(mobile(320));
  await legacy.addInitScript(() => {
    const unsupported = () => { throw new Error('Unsupported mock SDK method called'); };
    window.Telegram = { WebApp: {
      colorScheme: 'light', isVersionAtLeast: () => false, setHeaderColor: unsupported, setBackgroundColor: unsupported,
      BackButton: { show: unsupported },
    } };
  });
  await visit(legacy, '#product/1');
  await legacy.getByRole('link', { name: 'Оформить тестовый заказ' }).waitFor();
  await legacy.getByRole('button', { name: 'Назад' }).click();
  await legacy.getByRole('heading', { name: 'Витрина' }).waitFor();
  await legacy.close();
  console.log('PASS legacy SDK fallback to visible back link');

  const buyer = await browser.newPage(mobile(390));
  await visit(buyer);
  await buyer.locator('.ticket').first().waitFor();
  await capture(buyer, '01-vitrina');
  await buyer.getByRole('link',{name:'Профиль',exact:true}).click();
  await buyer.getByText('Тестовый профиль').waitFor();
  await capture(buyer,'04-profile');
  await buyer.getByRole('link',{name:'Пригласить друга'}).click();
  await buyer.locator('.invite-link').waitFor();
  await capture(buyer,'05-referrals');
  await buyer.getByRole('button',{name:'Назад'}).click();
  await buyer.getByRole('link',{name:'Баланс бонусов'}).click();
  await buyer.getByText('Начислений пока нет').waitFor();
  await buyer.getByRole('link',{name:'Витрина',exact:true}).click();
  const search = buyer.getByRole('searchbox');
  await search.fill('не найдено');
  await buyer.getByText('Ничего не найдено').waitFor();
  await search.fill('седан');
  assert.equal(await buyer.locator('.ticket').count(), 1);
  await buyer.getByRole('link', { name: /Городской седан/ }).click();
  await buyer.getByRole('heading', { name: 'Городской седан' }).waitFor();
  await capture(buyer, '02-tovar');
  await buyer.getByRole('button', { name: 'Назад' }).click();
  assert.equal(await search.inputValue(), 'седан');
  await buyer.getByRole('link', { name: /Городской седан/ }).click();
  await buyer.getByRole('link', { name: 'Оформить тестовый заказ' }).click();
  const submit = buyer.getByRole('button', { name: 'Создать тестовый заказ' });
  await submit.waitFor();
  let posts = 0;
  let release;
  const pending = new Promise((done) => { release = done; });
  await buyer.route('**/api/orders', async (route) => {
    if (route.request().method() === 'POST') {
      posts++;
      await pending;
    }
    await route.continue();
  });
  const button = await submit.boundingBox();
  const tap = () => buyer.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2);
  try {
    await tap();
    await buyer.locator('button[aria-busy=true]').waitFor();
    assert.equal((await submit.boundingBox()).width, button.width);
    assert.equal(await submit.isEnabled(), false);
    await tap();
  } finally {
    release();
  }
  await buyer.getByText('Заказ № 0001').waitFor();
  assert.equal(await buyer.locator('.order-slip').count(), 1);
  assert.equal(posts, 1);
  await buyer.reload();
  await buyer.getByText('Заказ № 0001').waitFor();
  await buyer.getByText('Принят', { exact: true }).waitFor();
  assert.equal((await buyer.request.get(url + '/api/owner')).status(), 403);
  assert.equal(await buyer.getByRole('link', { name: 'Управление' }).count(), 0);

  const stranger = await browser.newPage(mobile(390));
  await visit(stranger, '#order/1');
  await stranger.getByText('Запись не найдена.').waitFor();
  assert.equal((await stranger.request.get(url + '/api/orders/1')).status(), 404);
  await stranger.goto(url + '/#owner');
  await stranger.getByRole('heading', { name: 'Вход владельца в демо' }).waitFor();
  assert.equal(await stranger.getByRole('heading', { name: 'Товары' }).count(), 0);

  const owner = await browser.newPage(mobile(390));
  await visit(owner, '#owner');
  await owner.getByLabel('Локальный ключ владельца').fill(ownerKey);
  await owner.getByRole('button', { name: 'Войти' }).click();
  const management = owner.locator('.order-slip').filter({ hasText: 'Заказ № 0001' });
  await management.getByRole('combobox').selectOption('processing');
  await management.getByRole('button', { name: 'Сохранить' }).click();
  await management.locator('.order-status').getByText('В обработке', { exact: true }).waitFor();
  await buyer.reload();
  await buyer.getByText('В обработке', { exact: true }).waitFor();
  await capture(buyer, '03-zakazy');
  const orderListFits = await buyer.locator('.order-list').evaluate(async (list) => {
    const sample = list.firstElementChild;
    const extra = Array.from({ length: 10 }, () => sample.cloneNode(true));
    list.append(...extra);
    window.scrollTo(0, document.documentElement.scrollHeight);
    await new Promise((done) => requestAnimationFrame(done));
    const fits = list.lastElementChild.getBoundingClientRect().bottom <
      document.querySelector('nav').getBoundingClientRect().top;
    extra.forEach((node) => node.remove());
    window.scrollTo(0, 0);
    return fits;
  });
  assert.equal(orderListFits, true);
  console.log('PASS search → product → double tap → one order → reload → owner updates status → same order shows new status');
  console.log('PASS foreign order 404, customer admin API 403');

  await buyer.unroute('**/api/orders');
  await buyer.route('**/api/orders', (route) => route.abort());
  await buyer.reload();
  await buyer.getByText('Ошибка сети. Проверьте подключение.').waitFor();
  await buyer.unroute('**/api/orders');
  await buyer.getByRole('button', { name: 'Повторить' }).click();
  await buyer.getByText('Заказ № 0001').waitFor();
  await buyer.getByRole('link', { name: 'Витрина', exact: true }).click();
  await buyer.getByRole('button', { name: 'Пополнения' }).click();
  await buyer.getByRole('link', { name: /250 игровых монет/ }).click();
  await buyer.getByText('Товар недоступен').waitFor();
  assert.equal(await buyer.getByRole('link', { name: 'Оформить тестовый заказ' }).count(), 0);
  await buyer.getByRole('link', { name: 'Помощь', exact: true }).click();
  assert.equal(await buyer.getByRole('link', { name: '@dukoncha_example' }).getAttribute('href'), 'https://t.me/dukoncha_example');
  console.log('PASS empty results, empty orders, network failure and retry, sold-out product and configured support');

  await buyer.getByRole('link', { name: 'Витрина', exact: true }).click();
  await buyer.getByRole('button', { name: 'Все', exact: true }).click();
  await buyer.getByRole('link', { name: /Гоночное купе/ }).click();
  await buyer.getByRole('link', { name: 'Оформить тестовый заказ' }).click();
  await buyer.route('**/api/orders', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    assert.equal((await route.fetch()).status(), 201);
    await route.abort();
  });
  await submit.click();
  await buyer.getByText('Ошибка сети. Проверьте подключение.').waitFor();
  await buyer.unroute('**/api/orders');
  const coupe = owner.locator('details').filter({ hasText: 'Гоночное купе' });
  await coupe.getByText('Гоночное купе', { exact: true }).click();
  await coupe.getByRole('checkbox', { name: 'В витрине' }).uncheck();
  await coupe.getByRole('button', { name: 'Сохранить' }).click();
  // The order changed the revision before the owner's edit.
  await coupe.getByRole('button', { name: 'Обновить витрину' }).click();
  await coupe.getByText('Гоночное купе', { exact: true }).click();
  await coupe.getByRole('checkbox', { name: 'В витрине' }).uncheck();
  await coupe.getByRole('button', { name: 'Сохранить' }).click();
  await coupe.getByText('Черновик', { exact: true }).waitFor();
  await buyer.reload();
  await submit.click();
  await buyer.getByText('Заказ № 0002').waitFor();
  assert.equal(await buyer.locator('.order-slip').count(), 2);
  console.log('PASS retry after a lost order response returns the same order even after the product is hidden');

  await owner.getByText('Добавить товар', { exact: true }).click();
  const add = owner.locator('details').filter({ hasText: 'Добавить товар' });
  await add.getByLabel('Название на русском').fill('Пример владельца');
  await add.getByLabel('Название на таджикском').fill('Намунаи соҳиб');
  await add.getByLabel('Цена, сомони').fill('23.5');
  await add.getByLabel('Остаток').fill('2');
  await add.locator('input[type=file]').setInputFiles('src/assets/thumbnails/sedan.webp');
  await owner.evaluate(() => window.scrollTo(0,0));
  await owner.setViewportSize({width:390,height:Math.ceil((await add.boundingBox()).height)+160});
  await add.evaluate(element => element.scrollIntoView({block:'start'}));
  await add.screenshot({path:'screenshots/stage3/06-owner-product.png',animations:'disabled'});
  await owner.setViewportSize({width:390,height:844});
  await add.getByRole('button', { name: 'Сохранить' }).click();
  await owner.getByText('Пример владельца', { exact: true }).waitFor();
  for (const name of ['100 игровых монет', '250 игровых монет']) {
    const entry = owner.locator('details').filter({ hasText: name });
    await entry.getByText(name, { exact: true }).click();
    await entry.getByRole('checkbox', { name: 'В витрине' }).uncheck();
    await entry.getByRole('button', { name: 'Сохранить' }).click();
    await entry.getByText('Черновик', { exact: true }).waitFor();
  }
  await buyer.getByRole('link', { name: 'Витрина', exact: true }).click();
  await buyer.reload();
  await buyer.locator('.ticket').first().waitFor();
  assert.equal(await buyer.getByRole('button', { name: 'Пополнения' }).count(), 0);
  assert.equal(await buyer.getByText('Пример владельца').count(), 0);
  console.log('PASS owner adds a draft, hides products and removes an empty category from the catalog');
  const brandTab = owner.getByRole('button',{name:'Игры и сервисы'});
  await brandTab.click();
  await owner.getByText('Добавить бренд',{exact:true}).click();
  const brandForm = owner.locator('details').first();
  await brandForm.getByLabel('Название на русском').fill('Мой сервис');
  await brandForm.getByLabel('Название на таджикском').fill('Хизмати ман');
  await brandForm.getByLabel('Slug').fill('test-service');
  await brandForm.locator('input[type=file]').setInputFiles('src/assets/thumbnails/music.webp');
  await brandForm.getByRole('button',{name:'Сохранить'}).click();
  await owner.getByText('Мой сервис',{exact:true}).waitFor();
  const catalog = (await (await owner.request.get(url+'/api/owner')).json());
  const brand = catalog.brands.find(b => b.slug === 'test-service');
  assert.ok(brand.logo && !brand.visible);
  assert.equal((await owner.request.get(url+'/media/'+brand.logo)).headers()['content-type'],'image/webp');
  const invalid = await owner.request.post(url+'/api/owner/media',{headers:{'content-type':'image/png'},data:Buffer.from('<svg/>')});
  assert.equal(invalid.status(),400);
  const demoProduct = catalog.products.find(p => p.nameRu === 'Пример владельца');
  const patch = async data => owner.request.patch(url+'/api/owner/products/'+demoProduct.id,{data});
  assert.equal((await patch({revision:demoProduct.revision,published:true})).status(),200);
  const testOrder = await buyer.request.post(url+'/api/orders',{data:{productId:demoProduct.id,amount:2350,requestKey:crypto.randomUUID()}});
  assert.equal(testOrder.status(),201);
  const orderId = (await testOrder.json()).id;
  assert.equal((await patch({revision:demoProduct.revision+2,archived:true,nameRu:'Изменённое название'})).status(),200);
  assert.equal((await (await buyer.request.get(url+'/api/orders/'+orderId)).json()).nameRu,'Пример владельца');
  assert.ok(!(await (await buyer.request.get(url+'/api/products')).json()).some(p=>p.id===demoProduct.id));
  console.log('PASS profile, rewards, uploaded logo, blocked SVG, demo publication and archive with order snapshot');
  assert.deepEqual(errors, []);
} finally {
  if (browser) await browser.close();
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
