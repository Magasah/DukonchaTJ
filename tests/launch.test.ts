/** К запуску: рассылка, напоминания админу, авто-закрытие черновиков, отчёт за день, health-check. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, setup, uniqueReceipt } from './helpers.ts';
import { formatBroadcast, nextRecipients } from '../server/broadcast.ts';
import { dailyReportText, dushanbeDate, expireDrafts, remind } from '../server/jobs.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup({ ADMIN_2FA: 'optional' }); });
after(async () => { await h.close(); });

test('рассылка: только админ, одна за раз, аудитория по языку, заблокировавшие пропускаются', async () => {
  for (const [id, lang] of [['7001', 'ru'], ['7002', 'tj'], ['7003', 'en'], ['7004', 'tj']] as const) {
    const u = await h.login(id);
    await u('/me', 'PATCH', { lang });
  }
  await h.db.query("UPDATE users SET bot_blocked=true WHERE id='7004'");
  const buyer = await h.login('7005');
  assert.equal((await buyer('/admin/broadcasts', 'POST', { text: 'спам', audience: 'all' })).status, 403);

  const admin = await h.login(ADMIN);
  const info = (await admin('/admin/broadcasts')).body;
  assert.equal(info.sizes.tj, 1, 'заблокировавший бота не считается');
  assert.equal((await admin('/admin/broadcasts', 'POST', { text: '', audience: 'all' })).status, 400);
  assert.equal((await admin('/admin/broadcasts', 'POST', { text: 'x', audience: 'de' })).status, 400);
  assert.equal((await admin('/admin/broadcasts/test', 'POST', { text: 'Проба', audience: 'all' })).status, 200);
  assert.ok(h.events.includes('broadcast-test:' + ADMIN));

  const b = (await admin('/admin/broadcasts', 'POST', { text: 'Мы открылись!', audience: 'tj' })).body;
  assert.equal(b.total, 1);
  assert.ok(h.events.includes('broadcast:' + b.id));
  assert.equal((await admin('/admin/broadcasts', 'POST', { text: 'Вторая', audience: 'all' })).body.error, 'broadcast_running', 'две сразу нельзя');
  const recipients = await nextRecipients(h.db, { audience: 'tj', cursor: 0 });
  assert.deepEqual(recipients.map((r) => r.id), ['7002']);
  assert.equal((await admin(`/admin/broadcasts/${b.id}/stop`, 'POST', {})).status, 200);
  assert.equal((await admin('/admin/broadcasts', 'POST', { text: 'Теперь можно', audience: 'all' })).status, 201);
});

test('текст рассылки: HTML экранируется, **жирный** и __курсив__ работают', () => {
  assert.equal(formatBroadcast('<script>x</script> **Скидка** __до 10%__ & всё'), '&lt;script&gt;x&lt;/script&gt; <b>Скидка</b> <i>до 10%</i> &amp; всё');
});

test('черновик пополнения закрывается через 12 часов; напоминания админу — два и не больше', async () => {
  const u = await h.login('7010');
  const draft = (await u('/topups', 'POST', { amount: 5000, methodId: 'alif', requestKey: h.key() })).body;
  await h.db.query("UPDATE topups SET created_at = now() - interval '13 hours' WHERE id=$1", [draft.id]);
  assert.ok(await expireDrafts(h.db) >= 1);
  assert.equal((await h.db.query('SELECT status FROM topups WHERE id=$1', [draft.id])).rows[0].status, 'expired');
  // теперь можно открыть новую и отправить чек
  const t = (await u('/topups', 'POST', { amount: 5000, methodId: 'alif', requestKey: h.key() })).body;
  assert.equal((await u(`/topups/${t.id}/receipt`, 'POST', await uniqueReceipt(), 'image/png')).status, 200);

  const calls: string[] = [];
  const alerts = { remindTopup: async (id: string, m: number) => { calls.push(`t:${id === t.id}:${m}`); }, remindOrder: async () => {}, dailyReport: async () => {}, backup: async () => {}, leaderPrizes: async () => {}, ordersCancelled: async () => {} };
  await remind(h.db, alerts);
  assert.deepEqual(calls, [], 'свежий чек — не напоминаем');
  await h.db.query("UPDATE topups SET submitted_at = now() - interval '20 minutes' WHERE id=$1", [t.id]);
  await remind(h.db, alerts);
  await remind(h.db, alerts);
  assert.deepEqual(calls, ['t:true:15'], 'одно напоминание на 15 минуте');
  await h.db.query("UPDATE topups SET submitted_at = now() - interval '70 minutes' WHERE id=$1", [t.id]);
  await remind(h.db, alerts);
  await h.db.query("UPDATE topups SET submitted_at = now() - interval '10 hours' WHERE id=$1", [t.id]);
  await remind(h.db, alerts);
  assert.deepEqual(calls, ['t:true:15', 't:true:60'], 'второе на часе, третьего нет');
});

test('отчёт за день и health-check', async () => {
  const text = await dailyReportText(h.db, dushanbeDate());
  assert.match(text, /Итоги дня/);
  assert.match(text, /Выручка: <b>[\d\s,]+ TJS<\/b>/);
  const res = await fetch(h.base.replace('/api', '') + '/healthz');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('бэкап: шифруется, без ключа не открыть, восстанавливается в чистую базу с теми же балансами', async () => {
  const { createBackup, readBackup, restoreBackup } = await import('../server/backup.ts');
  const { initSecretBox } = await import('../server/secretbox.ts');
  const pgmod = (await import('pg')).default;
  const { migrate } = await import('../server/db.ts');
  const b = await createBackup(h.db);
  assert.ok(b.rows > 0 && b.name.endsWith('.dkb'));
  assert.ok(!b.file.toString('latin1').includes('users'), 'файл зашифрован');
  const before = (await h.db.query('SELECT (SELECT COALESCE(SUM(amount),0) FROM ledger)::text AS money, (SELECT COUNT(*) FROM users)::int AS users, (SELECT COUNT(*) FROM orders)::int AS orders')).rows[0];
  // чужой ключ — не открыть
  initSecretBox('другой-секрет-другой-секрет-другой-секрет');
  assert.throws(() => readBackup(b.file));
  initSecretBox('x'.repeat(40));
  const data = readBackup(b.file);
  const admin = new pgmod.Pool({ connectionString: (process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/x').replace(/\/[^/]*$/, '/postgres') });
  await admin.query('DROP DATABASE IF EXISTS dukoncha_restore_test');
  await admin.query('CREATE DATABASE dukoncha_restore_test');
  const fresh = new pgmod.Pool({ connectionString: (process.env.TEST_DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/x').replace(/\/[^/]*$/, '/dukoncha_restore_test') });
  try {
    await migrate(fresh);
    await restoreBackup(fresh, data);
    const after = (await fresh.query('SELECT (SELECT COALESCE(SUM(amount),0) FROM ledger)::text AS money, (SELECT COUNT(*) FROM users)::int AS users, (SELECT COUNT(*) FROM orders)::int AS orders')).rows[0];
    assert.deepEqual(after, before);
    await fresh.query("INSERT INTO ledger (user_id, amount, kind, note) VALUES (99999001, 100, 'adjust', 'тест')").catch(async () => {
      await fresh.query("INSERT INTO users (id, first_name) VALUES (99999001, 'x')");
      await fresh.query("INSERT INTO ledger (user_id, amount, kind, note) VALUES (99999001, 100, 'adjust', 'тест')");
    });
    await assert.rejects(fresh.query('UPDATE ledger SET amount = 1'), /append-only/, 'защита журнала снова работает');
    const id = (await fresh.query("INSERT INTO coin_tasks (channel, title, reward) VALUES ('TestChan', 't', 1) RETURNING id")).rows[0].id;
    assert.ok(id > 1, 'счётчики id продолжают после восстановленных');
  } finally {
    await fresh.end();
    await admin.query('DROP DATABASE IF EXISTS dukoncha_restore_test');
    await admin.end();
  }
});
