/** Товары «через вход»: Telegram Premium 1 месяц и монеты TikTok. Пароль и код зашифрованы, видны только админу, стираются. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, setup } from './helpers.ts';
import { cleanInput, cleanSecret } from '../server/catalog.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup({ ADMIN_2FA: 'optional' }); });
after(async () => { await h.close(); });

async function buyer(id: string, money = 100000) {
  const u = await h.login(id);
  await h.db.query("INSERT INTO ledger (user_id, kind, amount, note) VALUES ($1,'adjust',$2,'тест')", [id, money]);
  return u;
}
const productOf = async (cat: string) => (await h.db.query('SELECT id FROM products WHERE category_id=$1 AND active ORDER BY id LIMIT 1', [cat])).rows[0].id as number;

test('проверка полей: телефон Telegram, логин TikTok, пароль', () => {
  assert.equal(cleanInput('tg_login', '+992 900 12-34-56'), '+992900123456');
  assert.equal(cleanInput('tg_login', '992900123456'), '+992900123456');
  assert.equal(cleanInput('tg_login', '12345'), null);
  assert.equal(cleanInput('tiktok_login', 'User@Mail.com'), 'user@mail.com');
  assert.equal(cleanInput('tiktok_login', '@cool.user_1'), 'cool.user_1');
  assert.equal(cleanInput('tiktok_login', 'a b'), null);
  assert.equal(cleanSecret('tiktok_login', ''), null, 'пароль TikTok обязателен');
  assert.equal(cleanSecret('tg_login', ''), '', 'облачный пароль — по желанию');
  assert.equal(cleanSecret('tg_login', 'x'.repeat(200)), null);
  assert.equal(cleanSecret('game_id', 'anything'), '', 'для обычных товаров пароль игнорируется');
});

test('категории: TikTok и Premium 1 месяц — через вход, игры — по ID, NFT — по username', async () => {
  const shop = (await (await h.login('8000'))('/shop')).body;
  const type = (id: string) => shop.categories.find((c: { id: string }) => c.id === id)?.input_type;
  assert.equal(type('tiktok'), 'tiktok_login');
  assert.equal(type('tg-premium-login'), 'tg_login');
  assert.equal(type('dushanbe-drift'), 'install_id');
  assert.equal(type('cpm2'), 'game_id');
  assert.equal(type('standoff2'), 'game_id');
  assert.equal(type('nft'), 'tg_username');
  assert.ok(shop.products.some((p: { category_id: string }) => p.category_id === 'tg-premium-login'), 'Premium 1 месяц в витрине');
});

test('заказ TikTok через вход: пароль зашифрован, наружу не уходит, админ видит, после выполнения стёрт', async () => {
  const u = await buyer('8001');
  const productId = await productOf('tiktok');
  assert.equal((await u('/orders', 'POST', { kind: 'product', productId, recipient: 'me@mail.com', requestKey: h.key() })).body.error, 'secret', 'без пароля нельзя');
  const r = await u('/orders', 'POST', { kind: 'product', productId, recipient: 'me@mail.com', secret: 'P@ssw0rd!секрет', requestKey: h.key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.order.id;
  const row = (await h.db.query('SELECT secret_box FROM orders WHERE id=$1', [id])).rows[0];
  assert.ok(row.secret_box && !row.secret_box.toString('utf8').includes('P@ssw0rd'), 'в базе только шифр');
  const mine = (await u(`/orders/${id}`)).body;
  assert.ok(!JSON.stringify(mine).includes('P@ssw0rd') && !('secret_box' in mine), 'покупателю пароль не возвращается');
  assert.equal(mine.input_type, 'tiktok_login');

  const other = await buyer('8002');
  assert.equal((await other(`/admin/orders/${id}/secret`, 'POST', {})).status, 403, 'покупатель не открывает чужие данные');

  const admin = await h.login(ADMIN);
  const secret = (await admin(`/admin/orders/${id}/secret`, 'POST', {})).body;
  assert.deepEqual([secret.login, secret.password], ['me@mail.com', 'P@ssw0rd!секрет']);

  // код: покупатель не может ввести, пока не запросили
  assert.equal((await u(`/orders/${id}/code`, 'POST', { code: '123456' })).status, 404);
  assert.equal((await admin(`/admin/orders/${id}/request-code`, 'POST', {})).status, 200);
  assert.ok(h.events.includes('code-requested:' + id));
  assert.equal((await u(`/orders/${id}`)).body.code_needed, true);
  assert.equal((await other(`/orders/${id}/code`, 'POST', { code: '999999' })).status, 404, 'чужой ввести код не может');
  assert.equal((await u(`/orders/${id}/code`, 'POST', { code: '<script>' })).status, 400);
  assert.equal((await u(`/orders/${id}/code`, 'POST', { code: '482 913' })).status, 200);
  assert.ok(h.events.includes(`code:${id}:482913`));
  assert.equal((await admin(`/admin/orders/${id}/secret`, 'POST', {})).body.code, '482913');
  const after = (await u(`/orders/${id}`)).body;
  assert.equal(after.code_needed, false);
  assert.equal(after.code_sent, true);

  // выполнили — всё стёрто
  assert.equal((await admin(`/admin/orders/${id}/status`, 'POST', { status: 'done' })).status, 200);
  const wiped = (await h.db.query('SELECT secret_box, code_box, secret_wiped_at FROM orders WHERE id=$1', [id])).rows[0];
  assert.equal(wiped.secret_box, null);
  assert.equal(wiped.code_box, null);
  assert.ok(wiped.secret_wiped_at);
  assert.equal((await admin(`/admin/orders/${id}/request-code`, 'POST', {})).status, 409, 'по закрытому заказу код не запросить');
  // журнал: открытия данных записаны, сам пароль — нет
  await new Promise((r) => setTimeout(r, 100));
  const log = (await h.db.query("SELECT action, details::text FROM admin_log WHERE action LIKE '%secret%'")).rows;
  assert.ok(log.length >= 2);
  assert.ok(log.every((l) => !l.details.includes('P@ssw0rd')));
});

test('Premium 1 месяц через вход: телефон, без облачного пароля, отмена стирает данные', async () => {
  const u = await buyer('8003');
  const productId = await productOf('tg-premium-login');
  const bad = await u('/orders', 'POST', { kind: 'product', productId, recipient: '123', requestKey: h.key() });
  assert.equal(bad.body.error, 'recipient');
  const r = await u('/orders', 'POST', { kind: 'product', productId, recipient: '+992 900 11 22 33', secret: '', requestKey: h.key() });
  assert.equal(r.status, 201);
  assert.equal(r.body.order.recipient, '+992900112233');
  const admin = await h.login(ADMIN);
  await admin(`/admin/orders/${r.body.order.id}/request-code`, 'POST', {});
  await u(`/orders/${r.body.order.id}/code`, 'POST', { code: '55555' });
  await admin(`/admin/orders/${r.body.order.id}/status`, 'POST', { status: 'cancelled', reason: 'Неверный получатель' });
  const row = (await h.db.query('SELECT code_box FROM orders WHERE id=$1', [r.body.order.id])).rows[0];
  assert.equal(row.code_box, null, 'отмена тоже стирает код');
});

test('через 48 часов данные входа стираются, даже если заказ забыли закрыть', async () => {
  const u = await buyer('8004');
  const r = await u('/orders', 'POST', { kind: 'product', productId: await productOf('tiktok'), recipient: 'old@mail.com', secret: 'oldpass77', requestKey: h.key() });
  await h.db.query("UPDATE orders SET created_at = now() - interval '49 hours' WHERE id=$1", [r.body.order.id]);
  const { wipeOldLogins } = await import('../server/store.ts');
  assert.ok(await wipeOldLogins(h.db) >= 1);
  assert.equal((await h.db.query('SELECT secret_box FROM orders WHERE id=$1', [r.body.order.id])).rows[0].secret_box, null);
});

test('шуточные данные не проходят; «данные неверные» → покупатель присылает заново; молчит 24 ч — отмена с возвратом', async () => {
  assert.equal(cleanSecret('tiktok_login', '123'), null, 'короткий пароль');
  assert.equal(cleanSecret('tiktok_login', 'aaaaaaaa'), null, 'один символ');
  assert.equal(cleanInput('tiktok_login', 'zzzz'), null, 'логин из одного символа');
  const u = await buyer('8101', 50000);
  const productId = await productOf('tiktok');
  assert.equal((await u('/orders', 'POST', { kind: 'product', productId, recipient: 'cool.user', secret: 'cool.user', requestKey: h.key() })).body.error, 'secret', 'пароль = логин');

  const order = (await u('/orders', 'POST', { kind: 'product', productId, recipient: 'cool.user', secret: 'qwerty12', requestKey: h.key() })).body.order;
  const admin = await h.login(ADMIN);
  const stranger = await buyer('8102');
  assert.equal((await stranger(`/admin/orders/${order.id}/request-fix`, 'POST', { reason: 'bad_password' })).status, 403);
  assert.equal((await u(`/orders/${order.id}/fix`, 'POST', { recipient: 'cool.user', secret: 'newpass99' })).status, 404, 'без запроса оператора нельзя');
  assert.equal((await admin(`/admin/orders/${order.id}/request-fix`, 'POST', { reason: 'bad_password' })).status, 200);
  assert.ok(h.events.includes('fix-req:' + order.id));
  const view = (await u(`/orders/${order.id}`)).body;
  assert.equal(view.fix_needed, true);
  assert.equal(view.fix_reason, 'bad_password');
  assert.equal((await h.db.query('SELECT secret_box FROM orders WHERE id=$1', [order.id])).rows[0].secret_box, null, 'старый пароль стёрт');
  assert.equal((await u('/me')).body.fixOrder, order.id);

  assert.equal((await stranger(`/orders/${order.id}/fix`, 'POST', { recipient: 'x.user', secret: 'hacker123' })).status, 404, 'чужой заказ не исправить');
  assert.equal((await u(`/orders/${order.id}/fix`, 'POST', { recipient: 'cool.user', secret: '12' })).body.error, 'secret');
  assert.equal((await u(`/orders/${order.id}/fix`, 'POST', { recipient: 'real.user', secret: 'NewPass!2026' })).status, 200);
  assert.ok(h.events.includes('fix-sent:' + order.id));
  assert.equal((await u(`/orders/${order.id}/fix`, 'POST', { recipient: 'real.user', secret: 'Again!2026' })).status, 404, 'второй раз без нового запроса нельзя');
  const secret = (await admin(`/admin/orders/${order.id}/secret`, 'POST', {})).body;
  assert.deepEqual([secret.login, secret.password], ['real.user', 'NewPass!2026']);

  // снова «неверно», и покупатель молчит больше суток
  await admin(`/admin/orders/${order.id}/request-fix`, 'POST', { reason: 'no_account' });
  await h.db.query("UPDATE orders SET fix_requested_at = now() - interval '25 hours' WHERE id=$1", [order.id]);
  const before = (await u('/me')).body.balance;
  const { cancelStaleFixes } = await import('../server/store.ts');
  assert.deepEqual(await cancelStaleFixes(h.db), [order.id]);
  assert.deepEqual(await cancelStaleFixes(h.db), [], 'второй раз ничего');
  const after = (await u('/me')).body;
  assert.equal(after.balance, before + order.price, 'деньги вернулись');
  assert.equal(after.fixOrder, null);
  assert.equal((await u(`/orders/${order.id}`)).body.status, 'cancelled');
});

test('почта аккаунта для подписок ИИ: нижний регистр, мусор не проходит', () => {
  assert.equal(cleanInput('email', '  Muhammad.Dev+ai@Gmail.com '), 'muhammad.dev+ai@gmail.com');
  assert.equal(cleanInput('email', 'user@mail.co.uk'), 'user@mail.co.uk');
  for (const bad of ['', 'test', 'a@b', 'a b@gmail.com', '@gmail.com', 'x@gmail.c', 'a@gmail.com<script>', 123])
    assert.equal(cleanInput('email', bad), null, String(bad));
  assert.equal(cleanSecret('email', 'anything'), '');   // пароль для подписок не принимаем вовсе
});
