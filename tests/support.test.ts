/** Чат поддержки: фото из приложения. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, uniqueReceipt, ADMIN } from './helpers.ts';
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

test('хранение данных: старые чеки, фото и закрытые чаты удаляются, записи и деньги остаются', async () => {
  const { purgeOld, saveRetention, getRetention } = await import('../server/retention.ts');
  const before = await getRetention(h.db);
  await saveRetention(h.db, { receiptDays: 7, photoDays: 7, chatDays: 30 });
  try {
    const user = await h.login('3401');
    const admin = await h.login(ADMIN);
    // фото в чате: свежее и «старое»
    const r1 = await user(`/support/photo?key=${h.key()}`, 'POST', await uniqueReceipt(), 'image/png');
    const r2 = await user(`/support/photo?key=${h.key()}`, 'POST', await uniqueReceipt(), 'image/png');
    const oldPhoto = r1.body.messages.find((m: { image: boolean }) => m.image).id, newPhoto = r2.body.messages.at(-1).id;
    await h.db.query("UPDATE support_messages SET created_at = now() - interval '8 days' WHERE id=$1", [oldPhoto]);
    // одобренный чек 8 дней назад и ещё не проверенный
    const { rows: [u] } = await h.db.query('SELECT id FROM users WHERE id=3401');
    const ids = await h.db.query(`INSERT INTO topups (id, user_id, amount, pay_amount, method_id, method_name, details, recipient, status, receipt, request_key, reviewed_at)
      SELECT gen_random_uuid(), $1, 1000, 1000, id, name, '', '', s, '\\x01'::bytea, gen_random_uuid(), now() - interval '8 days'
      FROM payment_methods, (VALUES ('approved'), ('rejected')) v(s) LIMIT 2 RETURNING id, status`, [u.id]);
    // закрытый чат 31 день назад
    const { rows: [t] } = await h.db.query("INSERT INTO support_tickets (user_id, status, closed_at, updated_at) VALUES (3401, 'closed', now() - interval '31 days', now() - interval '31 days') RETURNING id");
    await h.db.query("INSERT INTO support_messages (ticket_id, author, text) VALUES ($1, 'user', 'старый вопрос')", [t.id]);

    let total = { receipts: 0, photos: 0, chats: 0 };
    for (let i = 0; i < 5; i++) { const r = await purgeOld(h.db); total = { receipts: total.receipts + r.receipts, photos: total.photos + r.photos, chats: total.chats + r.chats }; }
    assert.ok(total.receipts >= 2 && total.photos >= 1 && total.chats >= 1, JSON.stringify(total));

    const msgs = (await h.db.query('SELECT id, photo IS NULL AS gone, photo_purged_at IS NOT NULL AS purged FROM support_messages WHERE id = ANY($1)', [[oldPhoto, newPhoto]])).rows;
    assert.deepEqual(msgs.find((m) => m.id === oldPhoto), { id: oldPhoto, gone: true, purged: true });
    assert.deepEqual(msgs.find((m) => m.id === newPhoto), { id: newPhoto, gone: false, purged: false }, 'свежее фото не тронуто');
    for (const row of ids.rows) {
      const tp = (await h.db.query('SELECT status, receipt_purged_at, length(receipt) AS len FROM topups WHERE id=$1', [row.id])).rows[0];
      assert.equal(tp.status, row.status, 'запись пополнения осталась');
      assert.ok(tp.receipt_purged_at);
      assert.equal((await admin(`/topups/${row.id}/receipt`)).status, 410, 'админ видит «чек удалён», а не ошибку');
    }
    assert.equal((await h.db.query('SELECT count(*)::int AS n FROM support_tickets WHERE id=$1', [t.id])).rows[0].n, 0, 'старый закрытый чат удалён');
    assert.equal((await user('/support')).status, 200);
    // неверный срок — понятная ошибка
    await assert.rejects(saveRetention(h.db, { receiptDays: 1 }), /retention/);
  } finally {
    await saveRetention(h.db, before);
  }
});
