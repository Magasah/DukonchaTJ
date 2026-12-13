/** Чат поддержки: фото из приложения. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, uniqueReceipt } from './helpers.ts';
import { sniffImage } from '../server/security.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup(); });
after(async () => { await h.close(); });

test('фото в поддержку: только картинка, видит автор и не видит чужой; повтор не дублирует', async () => {
  const user = await h.login('3101');
  const stranger = await h.login('3102');
  const key = h.key();
  const png = Buffer.concat([await uniqueReceipt(), Buffer.from('<script>alert(1)</script>')]);
  const r = await user(`/support/photo?key=${key}`, 'POST', png, 'image/png');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const msg = r.body.messages.at(-1);
  assert.equal(msg.image, true);
  assert.equal((await user(`/support/photo?key=${key}`, 'POST', png, 'image/png')).body.messages.length, r.body.messages.length, 'повтор с тем же ключом не создал второе сообщение');
  const saved = (await h.db.query('SELECT photo FROM support_messages WHERE id=$1', [msg.id])).rows[0].photo as Buffer;
  assert.equal(sniffImage(saved), 'webp');
  assert.ok(!saved.toString('latin1').includes('<script'));
  const own = await fetch(h.base + `/support/photo/${msg.id}`, { headers: { authorization: 'Bearer ' + user.token } });
  assert.equal(own.status, 200);
  assert.equal(own.headers.get('content-type'), 'image/webp');
  assert.equal((await stranger(`/support/photo/${msg.id}`)).status, 404);
  // Не картинка (PDF, HTML, архив) — отказ, в базу ничего не попадает.
  for (const bad of [Buffer.from('%PDF-1.7\n'), Buffer.from('<html><script>x</script>'), Buffer.from('PK\x03\x04zip')]) {
    assert.equal((await user(`/support/photo?key=${h.key()}`, 'POST', bad, 'image/png')).status, 415);
  }
  assert.equal((await user('/support/photo?key=bad', 'POST', png, 'image/png')).status, 400);
});

test('аватарка: бот не затирает фото из Mini App; чужую аватарку видит только админ', async () => {
  const { upsertUser } = await import('../server/store.ts');
  await upsertUser(h.db, { id: '3201', username: 'a', firstName: 'A', lastName: '', photoUrl: 'https://t.me/i/userpic/320/abc.svg' });
  await upsertUser(h.db, { id: '3201', username: 'a', firstName: 'A', lastName: '', photoUrl: '' });   // сообщение боту
  assert.equal((await h.db.query('SELECT photo_url FROM users WHERE id=3201')).rows[0].photo_url, 'https://t.me/i/userpic/320/abc.svg');
  const stranger = await h.login('3202');
  assert.equal((await stranger('/avatar/3201')).status, 404);
  assert.equal((await stranger('/avatar/abc')).status, 404);
});

test('админ пишет покупателю из профиля/заказа: сообщение в его чате и в боте; покупатель так не может', async () => {
  const { ADMIN } = await import('./helpers.ts');
  const admin = await h.login(ADMIN);
  const user = await h.login('3301');
  const other = await h.login('3302');
  assert.equal((await other('/admin/users/3301/message', 'POST', { text: 'привет' })).status, 403);
  assert.equal((await admin('/admin/users/3301/message', 'POST', { text: '   ' })).status, 400);
  const r = await admin('/admin/users/3301/message', 'POST', { text: 'Пришлите, пожалуйста, правильный логин', orderId: 77 });
  assert.equal(r.status, 200);
  const chat = (await user('/support')).body;
  assert.equal(chat.messages.at(-1).author, 'admin');
  assert.equal(chat.messages.at(-1).text, 'Заказ №77: Пришлите, пожалуйста, правильный логин');
  // второе сообщение — в тот же чат
  const r2 = await admin('/admin/users/3301/message', 'POST', { text: 'Ещё вопрос' });
  assert.equal(r2.body.ticketId, r.body.ticketId);
});
