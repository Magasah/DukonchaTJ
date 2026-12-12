import { chromium } from 'playwright';
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';
// реалистичный «чек» для загрузки
const bars = []; for (let i = 0; i < 12; i++) bars.push({ input: await sharp({ create: { width: 200 + i * 30, height: 18, channels: 3, background: '#444' } }).png().toBuffer(), top: 300 + i * 40, left: 40 });
writeFileSync('/tmp/e2e-receipt.png', await sharp({ create: { width: 540, height: 960, channels: 3, background: '#fff' } }).composite([{ input: await sharp({ create: { width: 540, height: 150, channels: 3, background: '#1aa260' } }).png().toBuffer(), top: 0, left: 0 }, ...bars]).png().toBuffer());

// Сквозная проверка: node scripts/e2e.mjs (нужен запущенный сервер на 4173 с DEV_USER_ID и ADMIN_2FA=optional, чистая база).
const b = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
await p.addInitScript(() => { localStorage.setItem('dk-splash', 'off'); localStorage.setItem('dk-lang', 'ru'); });
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const shot = (n) => p.screenshot({ path: `/tmp/e2e-${n}.png` });
const step = async (name, fn) => { try { await fn(); console.log('✓', name); } catch (e) { console.log('✗', name, e.message.split('\n')[0]); await shot('FAIL-' + name.replace(/\s/g, '_')); throw e; } };

await step('1 пополнение: сумма и банк', async () => {
  await p.goto('http://127.0.0.1:4173/#/wallet/topup'); await p.waitForTimeout(1200);
  await p.locator('input').first().fill('50');
  await p.getByText('Alif', { exact: false }).first().click();
  await p.getByRole('button', { name: /Далее/ }).click(); await p.waitForTimeout(1200); await shot('1-transfer');
});
await step('2 загрузка чека', async () => {
  await p.locator('input[type=file]').first().setInputFiles('/tmp/e2e-receipt.png'); await p.waitForTimeout(1000);
  await p.getByRole('button', { name: /Отправить на проверку/ }).click(); await p.waitForTimeout(1500); await shot('2-pending');
  await p.getByText(/Чек на проверке/).first().waitFor({ timeout: 3000 });
});
await step('3 админ зачисляет', async () => {
  await p.goto('http://127.0.0.1:4173/#/admin/receipts'); await p.waitForTimeout(1500);
  await p.getByRole('button', { name: 'Зачислить' }).first().click(); await p.waitForTimeout(1500); await shot('3-approved');
});
await step('4 баланс 50 TJS', async () => {
  await p.goto('http://127.0.0.1:4173/#/wallet'); await p.waitForTimeout(1200);
  await p.getByText(/50 TJS/).first().waitFor({ timeout: 3000 }); await shot('4-wallet');
});
await step('5 покупка Dushanbe Drift', async () => {
  await p.goto('http://127.0.0.1:4173/#/c/dushanbe-drift'); await p.waitForTimeout(1500);
  await p.locator('.pack').first().click();
  await p.locator('.sheet .field input').last().fill('a1b2c3d4e5f60718293a4b5c6d7e8f90'); await shot('5-data');
  await p.getByRole('button', { name: /Далее/ }).click(); await p.waitForTimeout(1000); await shot('5-checkout');
  await p.getByRole('button', { name: /Оплатить/ }).click(); await p.waitForTimeout(1800); await shot('5-ordered');
});
await step('6 админ выполняет заказ', async () => {
  await p.goto('http://127.0.0.1:4173/#/admin/orders'); await p.waitForTimeout(1500);
  await shot('6-queue');
  await p.getByRole('button', { name: 'Выполнить' }).first().click(); await p.waitForTimeout(800); await shot('6-sheet');
  await p.getByRole('button', { name: 'Выполнен', exact: true }).click();
  await p.waitForTimeout(1500); await shot('6-done');
});
await step('7 окно отзыва у покупателя', async () => {
  await p.goto('http://127.0.0.1:4173/#/'); await p.reload(); await p.waitForTimeout(2000);   // покупатель открыл приложение из уведомления
  await p.getByText('Оцените покупку').waitFor({ timeout: 4000 }); await shot('7-review');
  await p.locator('.star-picker button').nth(4).click();
  await p.locator('.review-input').fill('Всё пришло быстро!');
  await p.getByRole('button', { name: 'Отправить отзыв' }).click(); await p.waitForTimeout(1500);
});
await step('8 отзыв виден публично', async () => {
  await p.goto('http://127.0.0.1:4173/#/reviews'); await p.waitForTimeout(1500);
  await p.getByText('Всё пришло быстро!').waitFor({ timeout: 3000 }); await shot('8-reviews');
});
console.log('JS errors:', errs);
await b.close();
