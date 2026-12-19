/** Клиент Fragment: сам входит кошельком (ton_proof), держит свежие cookies, понятно сообщает о причинах. Сеть — фейковая. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mnemonicNew, sha256_sync, signVerify } from '@ton/crypto';
import { beginCell } from '@ton/core';
import { createFragmentClient, createTonWallet, embeddedObject, normalizeCookies, FragmentError } from '../server/fragment.ts';

const DEST = 'EQBAjaOyi2wGWlk-EDkSabqqnF-MrrwMadnwqrurKpkla9nE';
const PAYLOAD = beginCell().storeUint(0, 32).storeStringTail('Telegram Stars Ref#abc').endCell().toBoc().toString('base64');

/** Мини-Fragment: страницы с hash, ton_proof на главной, API. Вход кошелька «протухает», пока не пройдёт checkTonProofAuth. */
function fakeFragment(publicKeyHex: () => string, opts: { blockPages?: boolean } = {}) {
  const state = { tonToken: 'old', logins: 0, calls: [] as string[] };
  const cookieOf = (h: Headers | Record<string, string>, name: string) => {
    const raw = h instanceof Headers ? h.get('cookie') ?? '' : h.cookie ?? '';
    return raw.split('; ').find((p) => p.startsWith(name + '='))?.split('=')[1];
  };
  const fetcher = (async (url: string | URL, init: RequestInit = {}) => {
    const u = new URL(String(url));
    const headers = init.headers as Record<string, string>;
    if (opts.blockPages) return new Response('<html>blocked</html>', { status: 403 });
    if (!init.method || init.method === 'GET') {
      const html = `<html><script>var x={"logged_in":true,"apiUrl":"https:\\/\\/fragment.com\\/api?hash=deadbeef01"};Wallet.init({"ton_proof":"proof-${state.logins}","x":"a}b"});</script></html>`;
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    }
    const body = new URLSearchParams(String(init.body));
    const method = body.get('method')!;
    state.calls.push(method);
    assert.equal(u.searchParams.get('hash'), 'deadbeef01');
    if (method === 'checkTonProofAuth') {
      const proof = JSON.parse(body.get('proof')!);
      const account = JSON.parse(body.get('account')!);
      const [wc, hashHex] = account.address.split(':');
      const w = Buffer.alloc(4); w.writeInt32BE(Number(wc));
      const dl = Buffer.alloc(4); dl.writeUInt32LE(proof.domain.lengthBytes);
      const ts = Buffer.alloc(8); ts.writeBigUInt64LE(BigInt(proof.timestamp));
      const msg = Buffer.concat([Buffer.from('ton-proof-item-v2/'), w, Buffer.from(hashHex, 'hex'), dl, Buffer.from(proof.domain.value), ts, Buffer.from(proof.payload)]);
      const digest = sha256_sync(Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from('ton-connect'), sha256_sync(msg)]));
      const ok = signVerify(digest, Buffer.from(proof.signature, 'base64'), Buffer.from(publicKeyHex(), 'hex'));
      if (!ok || proof.payload !== `proof-${state.logins}`) return Response.json({ error: 'Invalid proof' });
      state.logins++;
      state.tonToken = 'fresh' + state.logins;
      const res = Response.json({ ok: true });
      res.headers.append('set-cookie', `stel_ton_token=${state.tonToken}; path=/; secure; HttpOnly`);
      return res;
    }
    if (cookieOf(headers, 'stel_ton_token') !== state.tonToken) return Response.json({ need_ton: true });
    if (method === 'searchStarsRecipient') return body.get('query') === 'nobody' ? Response.json({ error: 'No Telegram users found.' }) : Response.json({ found: { recipient: 'R1', name: 'Pavel' } });
    if (method === 'initBuyStarsRequest') return Response.json({ req_id: 'REQ1', amount: '0.55' });
    if (method === 'getBuyStarsLink') return Response.json({ transaction: { validUntil: Math.floor(Date.now() / 1000) + 600, messages: [{ address: DEST, amount: '550000000', payload: PAYLOAD }] } });
    return Response.json({ error: 'unknown' });
  }) as typeof fetch;
  return { state, fetcher };
}

async function setup(opts?: { blockPages?: boolean }) {
  const seed = (await mnemonicNew(24)).join(' ');
  const wallet = await createTonWallet(seed, 'v5r1', 'key', (async () => Response.json({})) as typeof fetch);
  const fake = fakeFragment(() => wallet.account().publicKey, opts);
  const logs: string[] = [];
  const client = createFragmentClient('stel_ssid=s1; stel_dt=-300; stel_token=t1; stel_ton_token=old-expired; other=x', wallet, fake.fetcher, (m) => logs.push(m));
  return { client, fake, logs, wallet };
}

test('cookies: берём только stel_*, base64 тоже понимаем', () => {
  assert.equal(normalizeCookies('stel_ssid=a; _ga=1; stel_token=b'), 'stel_ssid=a; stel_token=b');
  assert.equal(normalizeCookies(Buffer.from('stel_ssid=a; stel_token=b').toString('base64')), 'stel_ssid=a; stel_token=b');
});

test('Wallet.init({...}) достаётся из HTML даже со скобками в строках', () => {
  assert.deepEqual(embeddedObject('x Wallet.init({"ton_proof":"p}{","n":{"a":1}}); y', 'Wallet.init('), { ton_proof: 'p}{', n: { a: 1 } });
  assert.equal(embeddedObject('nothing', 'Wallet.init('), null);
});

test('вход кошелька устарел → бот сам входит через ton_proof и получает цену', async () => {
  const { client, fake, logs } = await setup();
  const quote = await client.quote('stars', '@durov_test', 50);
  assert.equal(fake.state.logins, 1, 'вошёл кошельком ровно один раз');
  assert.equal(quote.tonNano, 550_000_000n);
  assert.equal(quote.recipientName, 'Pavel');
  assert.ok(logs.some((l) => l.includes('вход кошельком: ok')));
  // дальше работает со свежим cookie из Set-Cookie, без нового входа
  await client.quote('stars', 'durov_test', 100);
  assert.equal(fake.state.logins, 1);
  assert.ok(!logs.join('\n').includes('old-expired') && !logs.join('\n').includes('fresh'), 'значения cookies в лог не попадают');
});

test('получатель не найден — ошибка recipient, без лишнего входа', async () => {
  const { client, fake } = await setup();
  await client.quote('stars', 'a', 50);   // вошли
  await assert.rejects(client.quote('stars', 'nobody', 50), (e: FragmentError) => e.code === 'recipient');
  assert.equal(fake.state.logins, 1);
});

test('сервер заблокирован (403) — понятная причина в ошибке и логе', async () => {
  const { client, logs } = await setup({ blockPages: true });
  await assert.rejects(client.quote('stars', 'a', 50), (e: FragmentError) => e.code === 'blocked' && /HTTP 403/.test(e.message));
  assert.ok(logs.some((l) => l.includes('HTTP 403')));
});

test('«Проверить вход»: вход кошелька обновляется сам', async () => {
  const { client, fake } = await setup();
  const r = await client.check();
  assert.equal(r.wallet, true);
  assert.equal(r.telegram, true);
  assert.ok(fake.state.logins <= 1);
});
