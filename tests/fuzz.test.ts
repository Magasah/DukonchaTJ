/**
 * Фаззинг: каждый маршрут API получает мусор — неверные типы, отрицательные и огромные числа, массивы, вложенные объекты,
 * странные id в пути. Ни один ответ не должен быть 500 (необработанная ошибка), и сервер должен остаться живым.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN, setup } from './helpers.ts';

let h: Awaited<ReturnType<typeof setup>>;
before(async () => { h = await setup({ ADMIN_2FA: 'optional', RATE_LIMIT_SCALE: '10000' }); });
after(async () => { await h.close(); });

const routes: [string, string][] = [
  ['PATCH', '/me'], ['POST', '/me/terms'], ['POST', '/me/subscription'], ['POST', '/quote'], ['GET', '/shop/products/:id'], ['POST', '/banners/:id/click'],
  ['GET', '/orders/:id'], ['POST', '/orders'], ['POST', '/orders/:id/review'], ['POST', '/orders/:id/review/skip'], ['GET', '/reviews'],
  ['POST', '/topups'], ['POST', '/topups/:id/cancel'], ['GET', '/topups/:id/receipt'], ['POST', '/support/messages'], ['POST', '/support/close'],
  ['POST', '/admin/2fa/verify'], ['POST', '/admin/topups/:id/review'], ['POST', '/admin/orders/:id/status'], ['PUT', '/admin/pricing'],
  ['PUT', '/admin/methods/:id'], ['PUT', '/admin/rate'], ['PUT', '/admin/categories/:id'], ['POST', '/admin/products/preview'], ['POST', '/admin/products'],
  ['PUT', '/admin/products/:id'], ['POST', '/admin/products/:id/archive'], ['PUT', '/admin/reviews/:id'], ['PUT', '/admin/app'], ['POST', '/admin/banners'],
  ['PUT', '/admin/banners/:id'], ['GET', '/admin/users/:id'], ['POST', '/admin/users/:id/block'], ['POST', '/admin/users/:id/sessions/reset'],
  ['POST', '/admin/users/:id/note'], ['POST', '/admin/users/:id/adjust'], ['GET', '/admin/support/:id'], ['POST', '/admin/support/:id/reply'],
  ['POST', '/admin/support/:id/close'], ['GET', '/admin/log'], ['GET', '/admin/users'],
];
const ids = ['1', '0', '-1', 'abc', '99999999999999999999', '1.5', '00000000-0000-0000-0000-000000000000', '%00', 'null', "1' OR '1'='1", 'alif', '9007199254740993'];
const junk: unknown[] = [null, true, -1, 0, 1e309, 'x', '', [], [1, 2], {}, { a: { b: { c: [] } } }, '9'.repeat(400)];
const fields = ['amount', 'units', 'kind', 'recipient', 'requestKey', 'methodId', 'productId', 'text', 'rating', 'decision', 'reason', 'status', 'delivery',
  'lang', 'version', 'adult', 'blocked', 'note', 'code', 'price', 'cost_dirams', 'markup_bps', 'stock', 'images', 'season', 'contacts', 'fee_bps',
  'min_amount', 'title', 'link', 'starts_at', 'hidden', 'admin_reply', 'safetyBps', 'mode', 'rateMicro', 'requiredChannel', 'category_id', 'section', 'input'];

function bodies(): unknown[] {
  const out: unknown[] = [undefined, {}, [], 'string', 42];
  for (const f of fields) for (const v of junk) out.push({ [f]: v });
  out.push(Object.fromEntries(fields.map((f, i) => [f, junk[i % junk.length]])));
  out.push(JSON.parse('{"__proto__": {"isAdmin": true}, "constructor": {"prototype": {"x": 1}}}'));
  return out;
}

test('ни один маршрут не падает с 500 на мусоре (покупатель и админ)', { timeout: 300_000 }, async () => {
  const user = await h.login('5001');
  const admin = await h.login(ADMIN);
  const failures: string[] = [];
  const all = bodies();
  for (const call of [user, admin]) {
    for (const [method, path] of routes) {
      // Мусорные id — с пустым телом; мусорные тела — с id «1». Параллельно пачками.
      const jobs: [string, unknown][] = [];
      if (path.includes(':id')) for (const id of ids) jobs.push([path.replace(':id', encodeURIComponent(id)), method === 'GET' ? undefined : {}]);
      const base = path.replace(':id', '1');
      for (const body of method === 'GET' ? [undefined] : all) jobs.push([base, body]);
      for (let i = 0; i < jobs.length; i += 25) {
        await Promise.all(jobs.slice(i, i + 25).map(async ([p, body]) => {
          const r = await call(p, method, body);
          if (r.status >= 500 && r.status !== 503) failures.push(`${r.status} ${method} ${path} ${JSON.stringify(body)?.slice(0, 100)}`);
        }));
      }
    }
  }
  assert.deepEqual([...new Set(failures)].slice(0, 40), [], `500-е ответы (${failures.length})`);
  assert.equal(({} as Record<string, unknown>).isAdmin, undefined, 'прототип не загрязнён');
  assert.equal((await user('/me')).status, 200, 'сервер жив');
});

test('JSON-мусор и неправильные заголовки', async () => {
  const user = await h.login('5002');
  const raw = async (body: string, type = 'application/json') => (await fetch(h.base + '/orders', { method: 'POST', headers: { authorization: 'Bearer ' + user.token, 'content-type': type }, body })).status;
  for (const body of ['{', '{"a":', '[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[', '\u0000', '"x"', 'null', '{"amount": 1e999999}']) {
    const s = await raw(body);
    assert.ok(s >= 400 && s < 500, `${body} → ${s}`);
  }
  assert.ok((await raw('a=1&b=2', 'application/x-www-form-urlencoded')) < 500);
  assert.ok((await raw('<xml/>', 'text/xml')) < 500);
  const auth = ['Bearer', 'Bearer ', 'Bearer a.b', 'Basic xxx', 'Bearer ' + 'a'.repeat(10_000), 'Bearer eyJ1IjoiMSJ9.'];
  for (const a of auth) assert.equal((await fetch(h.base + '/me', { headers: { authorization: a } })).status, 401, a.slice(0, 30));
});
