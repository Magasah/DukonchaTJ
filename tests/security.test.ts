/** Безопасность: поддельные файлы, повторные чеки, initData, сессии, 2FA админа, журнал, заголовки. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import sharp from 'sharp';
import { ADMIN, BOT_TOKEN, setup, uniqueReceipt } from './helpers.ts';
import { readSession, signInitData, signSession, verifyInitData } from '../server/auth.ts';
import { checkTotp, fromBase32, sniffImage, totp, totpStep } from '../server/security.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup({ ADMIN_2FA: 'required' }); });
after(async () => { await h.close(); });

/** Открыть заявку на пополнение и вернуть её id. */
async function draft(call: Awaited<ReturnType<typeof h.login>>, amount = 5000) {
  const r = await call('/topups', 'POST', { amount, methodId: 'alif', requestKey: h.key() });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.id as string;
}

/** PNG, который заявляет 20 000 × 20 000 пикселей (бомба распаковки), но весит 60 байт. */
function pngBomb(): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(20000, 0); ihdr.writeUInt32BE(20000, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', Buffer.alloc(16)), chunk('IEND', Buffer.alloc(0))]);
}

test('до настройки 2FA админка закрыта даже для админа', async () => {
  const admin = await h.login(ADMIN);
  assert.equal((await admin('/admin/overview')).body.error, '2fa_setup');
  assert.equal((await admin('/admin/users/1/adjust', 'POST', { amount: 100, note: 'x', requestKey: h.key() })).body.error, '2fa_setup');
  assert.equal((await admin('/admin/2fa')).body.required, true);
});

test('загрузка чека: принимаем только настоящие картинки, тип определяем по содержимому', async () => {
  const user = await h.login('3001');
  const send = async (body: Buffer, type: string) => (await user(`/topups/${await draft(user)}/receipt`, 'POST', body, type));
  const cancelOpen = async () => { const w = (await user('/wallet')).body; if (w.open?.status === 'draft') await user(`/topups/${w.open.id}/cancel`, 'POST', {}); };

  const cases: [string, Buffer, string, string][] = [
    ['HTML под видом PNG', Buffer.from('<html><script>alert(1)</script></html>'.padEnd(300, ' ')), 'image/png', 'image'],
    ['SVG со скриптом', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="300" height="300"/></svg>'.padEnd(300, ' ')), 'image/svg+xml', 'image'],
    ['GIF (декодер выключен)', await sharp({ create: { width: 300, height: 300, channels: 3, background: '#f00' } }).gif().toBuffer(), 'image/gif', 'image'],
    ['PDF', Buffer.from('%PDF-1.7\n'.padEnd(400, '0')), 'application/pdf', 'pdf'],
    ['HEIC c iPhone без перекодирования', Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic\0\0\0\0mif1heic', 'latin1'), Buffer.alloc(300)]), 'image/heic', 'heic'],
    ['бомба 20000×20000', pngBomb(), 'image/png', 'image'],
    ['слишком маленькая', await sharp({ create: { width: 40, height: 40, channels: 3, background: '#fff' } }).png().toBuffer(), 'image/png', 'image'],
  ];
  for (const [name, body, type, code] of cases) {
    if (name === 'бомба 20000×20000') assert.equal(sniffImage(body), 'png');
    const r = await send(body, type);
    assert.equal(r.status, 415, name);
    assert.equal(r.body.error, code, name);
    await cancelOpen();
  }

  // Настоящий JPEG, но браузер не указал тип (бывает на Android) — принимаем.
  const jpeg = await sharp(await uniqueReceipt()).jpeg().toBuffer();
  assert.equal((await send(jpeg, 'application/octet-stream')).status, 200);
});

test('полиглот: PNG + приклеенный скрипт → сохраняется только картинка, без метаданных', async () => {
  const user = await h.login('3002');
  const png = await sharp(await uniqueReceipt()).withExif({ IFD0: { ImageDescription: '<script>alert(1)</script>' } }).png().toBuffer();
  const polyglot = Buffer.concat([png, Buffer.from('<script>alert(document.cookie)</script>')]);
  const id = await draft(user);
  assert.equal((await user(`/topups/${id}/receipt`, 'POST', polyglot, 'image/png')).status, 200);
  const saved = (await h.db.query('SELECT receipt FROM topups WHERE id=$1', [id])).rows[0].receipt as Buffer;
  assert.equal(sniffImage(saved), 'webp');
  assert.ok(!saved.toString('latin1').includes('<script'), 'скрипт не сохранился');
  assert.equal((await sharp(saved).metadata()).exif, undefined, 'EXIF удалён');
  const res = await fetch(h.base + `/topups/${id}/receipt`, { headers: { authorization: 'Bearer ' + user.token } });
  assert.equal(res.headers.get('content-type'), 'image/webp');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('повторный чек: тот же файл — отказ, пересохранённый — пропускаем с предупреждением админу', async () => {
  const a = await h.login('3003');
  const b = await h.login('3004');
  const receipt = await uniqueReceipt();
  const first = await draft(a);
  assert.equal((await a(`/topups/${first}/receipt`, 'POST', receipt, 'image/png')).status, 200);

  // тот же файл другим покупателем
  const stolen = await draft(b);
  const dup = await b(`/topups/${stolen}/receipt`, 'POST', receipt, 'image/png');
  assert.equal(dup.status, 409);
  assert.equal(dup.body.error, 'receipt_duplicate');
  // гонка: два одновременных одинаковых файла на две заявки — пройдёт ровно один
  await b(`/topups/${stolen}/cancel`, 'POST', {});
  const c = await h.login('3005');
  const race = await uniqueReceipt();
  const [x, y] = [await draft(b), await draft(c)];
  const results = await Promise.all([b(`/topups/${x}/receipt`, 'POST', race, 'image/png'), c(`/topups/${y}/receipt`, 'POST', race, 'image/png')]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);

  // тот же скриншот, но переслан через Telegram (пересжат в JPEG — другие байты) — пропускаем, админ видит предупреждение
  const d = await h.login('3006');
  const resaved = await sharp(receipt).jpeg({ quality: 70 }).toBuffer();
  const third = await draft(d);
  assert.equal((await d(`/topups/${third}/receipt`, 'POST', resaved, 'image/jpeg')).status, 200);
  const admin = await adminWith2fa();
  const row = (await admin('/admin/overview')).body.topups.find((t: { id: string }) => t.id === third);
  assert.equal(row.receipt_similar, first);
  assert.equal(row.similar_other_user, true);
  assert.ok(row.receipt_distance <= 26);
  // совсем другой чек — без предупреждения
  const e = await h.login('3007');
  const other = await draft(e);
  assert.equal((await e(`/topups/${other}/receipt`, 'POST', await uniqueReceipt(), 'image/png')).status, 200);
  const clean = (await admin('/admin/overview')).body.topups.find((t: { id: string }) => t.id === other);
  assert.equal(clean.receipt_similar, null);
});

test('initData: подделка, старая подпись, повтор ключа', () => {
  const user = { id: 42, first_name: 'A' };
  const now = Date.now();
  assert.ok(verifyInitData(signInitData(user, BOT_TOKEN), BOT_TOKEN));
  assert.equal(verifyInitData(signInitData(user, 'other:token_that_is_long_enough_123456'), BOT_TOKEN), null, 'чужой бот');
  assert.equal(verifyInitData(signInitData(user, BOT_TOKEN, Math.floor(now / 1000) - 2 * 3600), BOT_TOKEN), null, 'старше часа');
  const tampered = signInitData(user, BOT_TOKEN).replace('%22id%22%3A42', '%22id%22%3A1');
  assert.equal(verifyInitData(tampered, BOT_TOKEN), null, 'подменили id');
  assert.equal(verifyInitData(signInitData(user, BOT_TOKEN) + '&user=%7B%22id%22%3A1%7D', BOT_TOKEN), null, 'второй user');
});

test('сессии: поддельный токен, просроченный, сброс админом', async () => {
  const secret = 'x'.repeat(40);
  assert.equal((await fetch(h.base + '/me', { headers: { authorization: 'Bearer ' + signSession('3010', 'wrong-secret') } })).status, 401);
  assert.equal(readSession(signSession('3010', secret, 0, 10, Date.now() - 60_000), secret), null, 'просрочен');
  const [body] = signSession('3010', secret).split('.');
  const forged = Buffer.from(JSON.stringify({ u: ADMIN, v: 0, e: 9e9 })).toString('base64url') + '.' + signSession('3010', secret).split('.')[1];
  assert.notEqual(body, forged.split('.')[0]);
  assert.equal((await fetch(h.base + '/me', { headers: { authorization: 'Bearer ' + forged } })).status, 401, 'подмена id в токене');

  const user = await h.login('3011');
  assert.equal((await user('/me')).status, 200);
  const admin = await adminWith2fa();
  assert.equal((await admin('/admin/users/3011/sessions/reset', 'POST', {})).status, 200);
  assert.equal((await user('/me')).status, 401);
});

test('2FA админа: без неё админка закрыта, код одноразовый, перебор ограничен', async () => {
  const user = await h.login('3020');
  assert.equal((await user('/admin/2fa/setup', 'POST', {})).status, 403, 'покупатель не может');

  // админ из adminWith2fa уже включил 2FA — без подтверждения в этой вкладке доступа нет
  await adminWith2fa();
  const fresh = await h.login(ADMIN);
  assert.equal((await fresh('/admin/overview')).body.error, '2fa');
  fresh.headers['x-admin-proof'] = 'forged.proof';
  assert.equal((await fresh('/admin/overview')).body.error, '2fa');

  // шаг текущего кода уже потрачен при включении — берём следующий (окно ±30 с это допускает)
  const code = totp(otpSecret!, totpStep() + 1);
  const ok = await fresh('/admin/2fa/verify', 'POST', { code });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const proof = ok.body.proof as string;
  const replay = await fresh('/admin/2fa/verify', 'POST', { code });
  assert.equal(replay.status, 400, 'тот же код второй раз не принимается');
  fresh.headers['x-admin-proof'] = proof;
  assert.equal((await fresh('/admin/overview')).status, 200);

  // перебор: после 5 неверных кодов — пауза
  const codes = await Promise.all(Array.from({ length: 6 }, () => fresh('/admin/2fa/verify', 'POST', { code: '000000' })));
  assert.ok(codes.some((r) => r.status === 429 && r.body.error === 'otp_rate'));
  // в обязательном режиме выключить 2FA нельзя
  assert.equal((await fresh('/admin/2fa/disable', 'POST', { code: '123456' })).body.error, '2fa_required');
});

test('журнал действий админа: пишется на каждое изменение и не редактируется', async () => {
  const admin = await adminWith2fa();
  await admin('/admin/users/3011/note', 'POST', { note: 'проверить' });
  // запись делается сразу после ответа — даём ей миг
  let log: { action: string; target: string; details: Record<string, unknown> }[] = [];
  for (let i = 0; i < 20 && !log.some((l) => l.action === 'POST /admin/users/:id/note'); i++) {
    await new Promise((r) => setTimeout(r, 25));
    log = (await admin('/admin/log')).body;
  }
  const entry = log.find((l) => l.action === 'POST /admin/users/:id/note')!;
  assert.ok(entry);
  assert.equal(entry.target, '3011');
  assert.equal(entry.details.note, 'проверить');
  assert.ok(log.every((l) => !('code' in l.details)), 'коды 2FA в журнал не попадают');
  await assert.rejects(h.db.query('DELETE FROM admin_log'), /append-only/);
  await assert.rejects(h.db.query("UPDATE admin_log SET action='x'"), /append-only/);
});

test('заголовки, запросы-ловушки, лимиты', async () => {
  const res = await fetch(h.base + '/config');
  const csp = res.headers.get('content-security-policy') ?? '';
  const scriptSrc = /script-src ([^;]+)/.exec(csp)?.[1] ?? '';
  assert.ok(!scriptSrc.includes('unsafe-inline') && !scriptSrc.includes('unsafe-eval'), 'inline-скрипты запрещены');
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);

  const admin = await adminWith2fa();
  // попытка «загрязнить» запрос объектами и операторами
  const odd = await admin('/admin/users?q[$ne]=1&q[__proto__][x]=1');
  assert.equal(odd.status, 200);
  assert.equal(({} as Record<string, unknown>).x, undefined);
  // SQL-инъекция в поиске — просто текст
  assert.equal((await admin(`/admin/users?q=${encodeURIComponent("' OR 1=1; DROP TABLE users; --")}`)).status, 200);
  assert.ok((await h.db.query('SELECT 1 FROM users LIMIT 1')).rowCount);
  // слишком большой JSON
  const big = await admin('/admin/users/3011/note', 'POST', { note: 'x'.repeat(40_000) });
  assert.equal(big.status, 413);
  // перебор входа с одного IP
  const tries = await Promise.all(Array.from({ length: 130 }, () => fetch(h.base + '/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"initData":"bad"}' })));
  assert.ok(tries.some((r) => r.status === 429));
});

/* ---------- помощник: админ с включённой 2FA ---------- */
let otpSecret: Buffer | null = null;
let proof = '';
async function adminWith2fa() {
  const admin = await h.login(ADMIN);
  if (!otpSecret) {
    const setupRes = await admin('/admin/2fa/setup', 'POST', {});
    assert.equal(setupRes.status, 200);
    assert.match(setupRes.body.uri, /^otpauth:\/\/totp\//);
    otpSecret = fromBase32(setupRes.body.secret);
    assert.equal(checkTotp(otpSecret, '000000', 0), checkTotp(otpSecret, '000000', 0));
    const enabled = await admin('/admin/2fa/enable', 'POST', { code: totp(otpSecret, totpStep()) });
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    proof = enabled.body.proof;
  }
  admin.headers['x-admin-proof'] = proof;
  return admin;
}

