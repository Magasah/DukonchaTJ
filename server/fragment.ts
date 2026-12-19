/**
 * Fragment (fragment.com) + кошелёк TON: автоматическая покупка Telegram Stars и Premium.
 *
 * У Fragment нет публичного API — это те же запросы, что делает сайт fragment.com в браузере, когда вы вошли
 * и подключили Tonkeeper. Секреты (seed кошелька и cookies Fragment) живут только в переменных Railway,
 * в базу, логи и сообщения не попадают.
 *
 * Шаги одной покупки:
 *  1) поиск получателя по @username → внутренний recipient;
 *  2) init…Request → id заявки и цена в TON;
 *  3) get…Link → готовая транзакция (адрес, сумма в nanoTON, payload);
 *  4) подпись своим кошельком и отправка в сеть (tonapi);
 *  5) проверка: в истории кошелька появился исходящий перевод на этот адрес с этой суммой.
 */
import { Address, beginCell, Cell, external, internal, SendMode, storeMessage, storeStateInit } from '@ton/core';
import { mnemonicToPrivateKey, sha256_sync, sign } from '@ton/crypto';
import { WalletContractV4, WalletContractV5R1 } from '@ton/ton';

export type AutoKind = 'stars' | 'premium';

/** Готовая к оплате заявка Fragment. Суммы — только целые nanoTON (BigInt), как требуют правила денег проекта. */
export type Quote = { reqId: string; recipientName: string; dest: string; tonNano: bigint; payload: string; validUntil: number };

/** Причины, по которым Fragment не дал цену. По ним решаем, что писать админу. */
export type FragmentErrorCode = 'login' | 'telegram' | 'blocked' | 'recipient' | 'limit' | 'format' | 'network' | 'fragment';
export class FragmentError extends Error {
  readonly code: FragmentErrorCode;
  constructor(code: FragmentErrorCode, message: string) { super(message); this.code = code; }
}

export type FragmentClient = {
  quote(kind: AutoKind, username: string, units: number): Promise<Quote>;
  /** Проверка входа: при необходимости сам входит заново через кошелёк. Возвращает, что видит Fragment. */
  check(): Promise<{ telegram: boolean; wallet: boolean; relogged: boolean }>;
};

export type SignedTransfer = { boc: string; seqno: number; expiresAt: number };
export type TonWallet = {
  address: string;          // как в Tonkeeper (UQ…), для сверки
  version: 'v5r1' | 'v4';
  balance(): Promise<bigint>;
  seqno(): Promise<number>;
  sign(quote: Quote, seqno: number, expiresAt: number): Promise<SignedTransfer>;
  broadcast(boc: string): Promise<void>;
  /**
   * Наш перевод в истории кошелька: исходящий на dest с ТЕМ ЖЕ payload (у Fragment он уникален для каждой заявки, «Ref#…»),
   * не раньше since (unix, сек). Если tonapi не отдал тело сообщения — сверяем ещё и сумму. Возвращает хеш транзакции.
   */
  findTransfer(dest: string, tonNano: bigint, payload: string, since: number): Promise<string | null>;
  account(): { address: string; chain: string; walletStateInit: string; publicKey: string };
  /** Подпись TON Connect ton_proof (вход на сайт кошельком, как в Tonkeeper). Деньги не двигает. */
  tonProof(domain: string, payload: string, timestamp: number): string;
};

/* ---------------- Fragment ---------------- */

const FRAGMENT = 'https://fragment.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEVICE = JSON.stringify({ platform: 'android', appName: 'Tonkeeper', appVersion: '26.07.1', maxProtocolVersion: 2,
  features: ['SendTransaction', { name: 'SignData', types: ['text', 'binary', 'cell'] }, { name: 'SendTransaction', maxMessages: 255 }] });
const PAGES: Record<AutoKind, string> = { stars: 'stars/buy', premium: 'premium/gift' };

/** «stel_ssid=…; stel_token=…» или то же в base64 (так экспортируют некоторые расширения). */
export function normalizeCookies(raw: string): string {
  let text = raw.trim();
  if (!text.includes('stel_') && /^[A-Za-z0-9+/=_-]+$/.test(text)) { try { text = Buffer.from(text, 'base64').toString('utf8').trim(); } catch { /* как есть */ } }
  return text.split(/;\s*|\n/).map((p) => p.trim()).filter((p) => /^stel_[a-z_]+=/i.test(p)).join('; ');
}

/** JSON-объект сразу после маркера в HTML, например `Wallet.init({...})`. */
export function embeddedObject(html: string, marker: string): Record<string, unknown> | null {
  const at = html.indexOf(marker);
  if (at < 0) return null;
  let i = html.indexOf('{', at + marker.length);
  if (i < 0) return null;
  const start = i;
  let depth = 0; let inStr = false; let esc = false;
  for (; i < html.length; i++) {
    const c = html[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(html.slice(start, i + 1)); } catch { return null; } }
  }
  return null;
}

export function createFragmentClient(cookiesRaw: string, wallet: Pick<TonWallet, 'account' | 'tonProof'>, fetcher: typeof fetch = fetch, log: (m: string) => void = console.log): FragmentClient {
  // Живая «банка» cookies: Fragment иногда меняет их в ответах (Set-Cookie) — держим свежие, как браузер.
  const jar = new Map<string, string>();
  for (const part of normalizeCookies(cookiesRaw).split('; ')) { const i = part.indexOf('='); if (i > 0) jar.set(part.slice(0, i), part.slice(i + 1)); }
  if (!jar.has('stel_dt')) jar.set('stel_dt', '-300');
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const hashes = new Map<string, { hash: string; until: number }>();
  let lastLogin = 0;
  let loginRun: Promise<void> | null = null;

  async function request(url: string, init: RequestInit & { xhr?: boolean } = {}): Promise<Response> {
    const headers: Record<string, string> = { cookie: cookieHeader(), 'user-agent': UA, 'accept-language': 'en-US,en;q=0.9,ru;q=0.8', ...(init.headers as Record<string, string> ?? {}) };
    let res: Response;
    try { res = await fetcher(url, { ...init, headers, redirect: 'manual', signal: AbortSignal.timeout(20_000) }); }
    catch (error) { throw new FragmentError('network', 'Fragment недоступен: ' + (error as Error).message); }
    const set = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const line of set) {
      const [pair, ...attrs] = line.split(';');
      const i = pair.indexOf('=');
      if (i <= 0) continue;
      const name = pair.slice(0, i).trim(); const value = pair.slice(i + 1).trim();
      if (!name.startsWith('stel_')) continue;
      const expired = !value || value === 'deleted' || attrs.some((a) => /max-age=0\b/i.test(a) || /expires=thu, 01 jan 1970/i.test(a));
      if (expired) jar.delete(name); else jar.set(name, value);
    }
    return res;
  }

  /** Страница Fragment → hash для /api. Пишем в лог, что увидели (без секретов), чтобы причина была понятна. */
  async function page(path: string): Promise<{ hash: string; html: string; telegram: boolean }> {
    const res = await request(`${FRAGMENT}/${path}`, { headers: { accept: 'text/html,application/xhtml+xml', referer: `${FRAGMENT}/` } });
    const html = await res.text();
    const hash = html.replace(/\\\//g, '/').match(/\/api\?hash=([a-f0-9]{8,})/i)?.[1];
    const telegram = /"logged_in"\s*:\s*true/.test(html) || jar.has('stel_token') && !/"logged_in"\s*:\s*false/.test(html);
    if (res.status !== 200 || !hash) {
      log(`[fragment] /${path}: HTTP ${res.status}, ${html.length} байт, hash ${hash ? 'есть' : 'нет'}, logged_in ${/"logged_in"\s*:\s*true/.test(html)}, cookies ${[...jar.keys()].join(',')}`);
      if (res.status === 403 || res.status === 429 || res.status >= 500) throw new FragmentError('blocked', `Fragment не пускает сервер (HTTP ${res.status})`);
      if (res.status >= 300 && res.status < 400) throw new FragmentError('login', `Fragment перенаправил на ${res.headers.get('location') ?? '?'} — нужен вход`);
      throw new FragmentError('blocked', `Fragment отдал страницу без ключа API (HTTP ${res.status})`);
    }
    return { hash, html, telegram };
  }

  async function hashFor(path: string): Promise<string> {
    const cached = hashes.get(path);
    if (cached && cached.until > Date.now()) return cached.hash;
    const { hash } = await page(path);
    hashes.set(path, { hash, until: Date.now() + 10 * 60_000 });
    return hash;
  }

  async function post<T>(path: string, method: string, params: Record<string, string>): Promise<T> {
    let data: Record<string, unknown> = {};
    for (let attempt = 0; attempt < 2; attempt++) {
      const hash = await hashFor(path);
      const res = await request(`${FRAGMENT}/api?hash=${hash}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', 'x-requested-with': 'XMLHttpRequest',
          accept: 'application/json, text/javascript, */*; q=0.01', origin: FRAGMENT, referer: `${FRAGMENT}/${path}`, 'x-aj-referer': `${FRAGMENT}/${path}`,
          'sec-fetch-dest': 'empty', 'sec-fetch-mode': 'cors', 'sec-fetch-site': 'same-origin' },
        body: new URLSearchParams({ ...params, method }).toString(),
      });
      const text = await res.text();
      try { data = JSON.parse(text); }
      catch {
        hashes.delete(path);
        log(`[fragment] ${method}: HTTP ${res.status}, не JSON (${text.length} байт)`);
        throw new FragmentError(res.status === 401 || res.status === 403 ? 'login' : 'format', `Fragment ответил не JSON (HTTP ${res.status})`);
      }
      if (String(data.error ?? '').trim().toLowerCase() === 'bad request') { hashes.delete(path); continue; }   // ключ API устарел — берём новый
      break;
    }
    if (data.need_ton) { log(`[fragment] ${method}: need_ton — кошелёк не подключён`); throw new FragmentError('login', 'Fragment: кошелёк не подключён'); }
    if (data.error) {
      const msg = String(data.error);
      log(`[fragment] ${method}: ${msg.slice(0, 200)}`);
      if (/session expired|invoice expired/i.test(msg) && /Link$/.test(method)) throw new FragmentError('fragment', 'Fragment: заявка устарела');
      if (/log ?in|authoriz|access denied|connect.*wallet|wallet.*connect|ton wallet/i.test(msg)) throw new FragmentError('login', 'Fragment: ' + msg);
      if (/not found|no telegram user|invalid user|can.?t be|cannot be|unavailable for|no user/i.test(msg)) throw new FragmentError('recipient', 'Fragment: ' + msg);
      if (/kyc|verif/i.test(msg)) throw new FragmentError('limit', 'Fragment: ' + msg);
      throw new FragmentError('fragment', 'Fragment: ' + msg);
    }
    return data as T;
  }

  /**
   * Вход кошельком (TON Connect ton_proof) — то же, что «Connect TON» в браузере, только подписывает сервер.
   * Обновляет stel_ton_token; если кошелёк привязан к аккаунту Telegram на Fragment — приходит и stel_token.
   */
  async function walletLogin() {
    if (loginRun) return loginRun;
    loginRun = (async () => {
      lastLogin = Date.now();
      hashes.clear();
      const { hash, html } = await page('');
      const challenge = embeddedObject(html, 'Wallet.init(')?.ton_proof;
      if (typeof challenge !== 'string' || !challenge) { log('[fragment] вход: на главной нет ton_proof'); throw new FragmentError('blocked', 'Fragment не дал войти кошельком (нет проверки ton_proof)'); }
      const timestamp = Math.floor(Date.now() / 1000);
      const domain = 'fragment.com';
      const proof = { timestamp, domain: { lengthBytes: Buffer.byteLength(domain), value: domain }, payload: challenge, signature: wallet.tonProof(domain, challenge, timestamp) };
      hashes.set('', { hash, until: Date.now() + 10 * 60_000 });
      await post('', 'checkTonProofAuth', { account: JSON.stringify(wallet.account()), device: DEVICE, proof: JSON.stringify(proof) });
      hashes.clear();
      log(`[fragment] вход кошельком: ok · ton ${jar.has('stel_ton_token') ? 'да' : 'нет'} · telegram ${jar.has('stel_token') ? 'да' : 'нет'}`);
      if (!jar.has('stel_ton_token')) throw new FragmentError('login', 'Fragment не выдал вход кошелька');
    })().finally(() => { loginRun = null; });
    return loginRun;
  }

  /** Любой вызов: при ошибке входа один раз входим кошельком заново и повторяем. */
  async function withLogin<T>(run: () => Promise<T>): Promise<T> {
    try { return await run(); }
    catch (error) {
      const fe = error as FragmentError;
      if (!(error instanceof FragmentError) || (fe.code !== 'login' && fe.code !== 'blocked') || Date.now() - lastLogin < 60_000) throw error;
      await walletLogin();
      try { return await run(); }
      catch (again) {
        if (again instanceof FragmentError && again.code === 'login' && !jar.has('stel_token')) throw new FragmentError('telegram', 'Нужен вход Telegram на Fragment: обновите FRAGMENT_COOKIES один раз');
        throw again;
      }
    }
  }

  async function quoteOnce(kind: AutoKind, username: string, units: number): Promise<Quote> {
    const path = PAGES[kind];
    const query = username.replace(/^@/, '');
    const unitKey = kind === 'stars' ? 'quantity' : 'months';
    const found = await post<{ found?: { recipient?: string; name?: string } }>(path,
      kind === 'stars' ? 'searchStarsRecipient' : 'searchPremiumGiftRecipient', { query, [unitKey]: String(units) });
    const recipient = found.found?.recipient;
    if (!recipient) throw new FragmentError('recipient', `Fragment не нашёл @${query}`);
    const init = await post<{ req_id?: string }>(path, kind === 'stars' ? 'initBuyStarsRequest' : 'initGiftPremiumRequest', { recipient, [unitKey]: String(units) });
    if (!init.req_id) throw new FragmentError('format', 'Fragment не вернул номер заявки');
    const link = await post<{ transaction?: { validUntil?: number; messages?: { address?: string; amount?: string; payload?: string; stateInit?: string }[] } }>(path,
      kind === 'stars' ? 'getBuyStarsLink' : 'getGiftPremiumLink',
      { id: init.req_id, show_sender: '0', transaction: '1', account: JSON.stringify(wallet.account()), device: DEVICE });
    const messages = link.transaction?.messages ?? [];
    // Платим только «один перевод на один адрес без кода контракта» — всё остальное подозрительно, не подписываем.
    if (messages.length !== 1 || messages[0].stateInit) throw new FragmentError('format', `Fragment прислал необычную транзакцию (${messages.length} сообщ.)`);
    const m = messages[0];
    if (!m.address || !/^\d{1,15}$/.test(String(m.amount ?? '')) || !m.payload) throw new FragmentError('format', 'Fragment прислал неполную транзакцию');
    try { Address.parse(m.address); } catch { throw new FragmentError('format', 'Fragment прислал неверный адрес'); }
    return { reqId: init.req_id, recipientName: found.found?.name ?? '', dest: m.address, tonNano: BigInt(m.amount!), payload: m.payload,
      validUntil: Number(link.transaction?.validUntil) || Math.floor(Date.now() / 1000) + 300 };
  }

  return {
    quote: (kind, username, units) => withLogin(() => quoteOnce(kind, username, units)),
    async check() {
      hashes.clear();
      let relogged = false;
      if (!jar.has('stel_ton_token')) { await walletLogin(); relogged = true; }
      let p = await page(PAGES.stars).catch(async (e) => { if (relogged) throw e; await walletLogin(); relogged = true; return page(PAGES.stars); });
      if (!p.telegram && !relogged) { await walletLogin(); relogged = true; p = await page(PAGES.stars); }
      return { telegram: p.telegram, wallet: jar.has('stel_ton_token'), relogged };
    },
  };
}

/* ---------------- кошелёк TON ---------------- */

const TONAPI = 'https://tonapi.io/v2';
const b64 = (s: string) => { const t = s.replace(/-/g, '+').replace(/_/g, '/'); return t + '='.repeat((4 - (t.length % 4)) % 4); };

export async function createTonWallet(seed: string, versionRaw: string | undefined, tonapiKey: string, fetcher: typeof fetch = fetch): Promise<TonWallet> {
  const words = seed.trim().split(/\s+/);
  if (words.length !== 24) throw new Error('FRAGMENT_SEED: нужны 24 слова через пробел');
  const keys = await mnemonicToPrivateKey(words);
  const version = versionRaw?.toLowerCase() === 'v4' ? 'v4' : 'v5r1';
  const contract = version === 'v4' ? WalletContractV4.create({ workchain: 0, publicKey: keys.publicKey }) : WalletContractV5R1.create({ workchain: 0, publicKey: keys.publicKey });
  const raw = contract.address.toRawString();
  const friendly = contract.address.toString({ bounceable: false, urlSafe: true });

  async function api<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetcher(TONAPI + path, { ...init, headers: { authorization: `Bearer ${tonapiKey}`, 'content-type': 'application/json', ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`tonapi ${path.split('?')[0]}: ${res.status} ${(await res.text()).slice(0, 200)}`);
    return (res.status === 204 ? {} : await res.json()) as T;
  }
  async function state() { return api<{ balance: number | string; status: string }>(`/accounts/${raw}`); }

  return {
    address: friendly,
    version,
    async balance() { return BigInt((await state()).balance); },
    async seqno() {
      if ((await state()).status !== 'active') return 0;
      return Number((await api<{ seqno: number }>(`/wallet/${raw}/seqno`)).seqno);
    },
    async sign(quote, seqno, expiresAt) {
      const dest = Address.parse(quote.dest);
      const bounce = Address.isFriendly(quote.dest) ? Address.parseFriendly(quote.dest).isBounceable : true;
      const message = internal({ to: dest, value: quote.tonNano, bounce, body: Cell.fromBase64(b64(quote.payload)) });
      const sendMode = SendMode.PAY_GAS_SEPARATELY + SendMode.IGNORE_ERRORS;
      const body = version === 'v4'
        ? (contract as WalletContractV4).createTransfer({ seqno, secretKey: keys.secretKey, messages: [message], sendMode, timeout: expiresAt })
        : (contract as WalletContractV5R1).createTransfer({ seqno, secretKey: keys.secretKey, messages: [message], sendMode, timeout: expiresAt });
      const ext = external({ to: contract.address, init: seqno === 0 ? contract.init : undefined, body });
      return { boc: beginCell().store(storeMessage(ext)).endCell().toBoc().toString('base64'), seqno, expiresAt };
    },
    async broadcast(boc) { await api('/blockchain/message', { method: 'POST', body: JSON.stringify({ boc }) }); },
    async findTransfer(destRaw, tonNano, payload, since) {
      const dest = Address.parse(destRaw);
      const bodyHash = Cell.fromBase64(b64(payload)).hash();
      const { transactions } = await api<{ transactions: { hash: string; utime: number; out_msgs?: { destination?: { address?: string }; value?: number | string; raw_body?: string }[] }[] }>(
        `/blockchain/accounts/${raw}/transactions?limit=40`);
      for (const tx of transactions ?? []) {
        if (tx.utime < since - 120) continue;
        for (const out of tx.out_msgs ?? []) {
          try {
            if (!out.destination?.address || !Address.parse(out.destination.address).equals(dest)) continue;
            if (out.raw_body) {
              const body = Cell.fromBoc(Buffer.from(out.raw_body, /^[0-9a-f]+$/i.test(out.raw_body) ? 'hex' : 'base64'))[0];
              if (body.hash().equals(bodyHash)) return tx.hash;
            } else if (BigInt(out.value ?? -1) === tonNano) return tx.hash;
          } catch { /* чужой формат — пропускаем */ }
        }
      }
      return null;
    },
    tonProof(domain, payload, timestamp) {
      return tonProofSignature(contract.address.workChain, contract.address.hash, domain, payload, timestamp, keys.secretKey);
    },
    account() {
      return { address: raw, chain: '-239', publicKey: keys.publicKey.toString('hex'),
        walletStateInit: beginCell().store(storeStateInit(contract.init)).endCell().toBoc().toString('base64') };
    },
  };
}

/** Подпись ton_proof по стандарту TON Connect (ton-proof-item-v2). Возвращает base64. */
export function tonProofSignature(workchain: number, addrHash: Buffer, domain: string, payload: string, timestamp: number, secretKey: Buffer): string {
  const wc = Buffer.alloc(4); wc.writeInt32BE(workchain);
  const dl = Buffer.alloc(4); dl.writeUInt32LE(Buffer.byteLength(domain));
  const ts = Buffer.alloc(8); ts.writeBigUInt64LE(BigInt(timestamp));
  const message = Buffer.concat([Buffer.from('ton-proof-item-v2/'), wc, addrHash, dl, Buffer.from(domain), ts, Buffer.from(payload)]);
  const digest = sha256_sync(Buffer.concat([Buffer.from([0xff, 0xff]), Buffer.from('ton-connect'), sha256_sync(message)]));
  return sign(digest, secretKey).toString('base64');
}

/** Курс TON → RUB (tonapi), микрорубли за 1 TON, кеш 5 минут. */
export function tonRubRate(tonapiKey: string, fetcher: typeof fetch = fetch) {
  let cache: { micro: bigint; until: number } | null = null;
  return async (): Promise<bigint> => {
    if (cache && cache.until > Date.now()) return cache.micro;
    const res = await fetcher(`${TONAPI}/rates?tokens=ton&currencies=rub`, { headers: { authorization: `Bearer ${tonapiKey}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error('tonapi rates: ' + res.status);
    const rub = Number((await res.json() as { rates?: { TON?: { prices?: { RUB?: number } } } }).rates?.TON?.prices?.RUB);
    if (!Number.isFinite(rub) || rub <= 0) throw new Error('tonapi rates: нет курса TON/RUB');
    cache = { micro: BigInt(Math.round(rub * 1e6)), until: Date.now() + 5 * 60_000 };
    return cache.micro;
  };
}
