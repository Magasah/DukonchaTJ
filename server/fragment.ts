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
import { mnemonicToPrivateKey } from '@ton/crypto';
import { WalletContractV4, WalletContractV5R1 } from '@ton/ton';

export type AutoKind = 'stars' | 'premium';

/** Готовая к оплате заявка Fragment. Суммы — только целые nanoTON (BigInt), как требуют правила денег проекта. */
export type Quote = { reqId: string; recipientName: string; dest: string; tonNano: bigint; payload: string; validUntil: number };

/** Причины, по которым Fragment не дал цену. По ним решаем, что писать админу. */
export type FragmentErrorCode = 'login' | 'recipient' | 'limit' | 'format' | 'network' | 'fragment';
export class FragmentError extends Error {
  readonly code: FragmentErrorCode;
  constructor(code: FragmentErrorCode, message: string) { super(message); this.code = code; }
}

export type FragmentClient = {
  quote(kind: AutoKind, username: string, units: number): Promise<Quote>;
  check(): Promise<void>;   // вход в Fragment жив?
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
};

/* ---------------- Fragment ---------------- */

const FRAGMENT = 'https://fragment.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEVICE = JSON.stringify({ platform: 'windows', appName: 'Tonkeeper', appVersion: '4.1.0', maxProtocolVersion: 2,
  features: ['SendTransaction', { name: 'SendTransaction', maxMessages: 4 }] });
const PAGES: Record<AutoKind, string> = { stars: 'stars/buy', premium: 'premium/gift' };

/** «stel_ssid=…; stel_token=…» или то же в base64 (так экспортируют некоторые расширения). */
export function normalizeCookies(raw: string): string {
  let text = raw.trim();
  if (!text.includes('=') && /^[A-Za-z0-9+/=_-]+$/.test(text)) { try { text = Buffer.from(text, 'base64').toString('utf8').trim(); } catch { /* как есть */ } }
  return text.split(/;\s*|\n/).map((p) => p.trim()).filter((p) => /^stel_[a-z_]+=/i.test(p)).join('; ');
}

export function createFragmentClient(cookiesRaw: string, wallet: Pick<TonWallet, 'account'>, fetcher: typeof fetch = fetch): FragmentClient {
  const cookies = normalizeCookies(cookiesRaw);
  const hashes = new Map<AutoKind, { hash: string; until: number }>();

  async function hashFor(kind: AutoKind): Promise<string> {
    const cached = hashes.get(kind);
    if (cached && cached.until > Date.now()) return cached.hash;
    let res: Response;
    try { res = await fetcher(`${FRAGMENT}/${PAGES[kind]}`, { headers: { cookie: cookies, 'user-agent': UA, accept: 'text/html' }, signal: AbortSignal.timeout(15_000) }); }
    catch (error) { throw new FragmentError('network', 'Fragment недоступен: ' + (error as Error).message); }
    const html = await res.text();
    const hash = html.match(/\/api\?hash=([a-f0-9]{8,})/i)?.[1];
    if (!hash) throw new FragmentError('login', 'Fragment не отдал страницу покупки — вход устарел, обновите FRAGMENT_COOKIES');
    hashes.set(kind, { hash, until: Date.now() + 10 * 60_000 });
    return hash;
  }

  async function call<T = Record<string, unknown>>(kind: AutoKind, method: string, params: Record<string, string>): Promise<T> {
    const hash = await hashFor(kind);
    let res: Response;
    try {
      res = await fetcher(`${FRAGMENT}/api?hash=${hash}`, {
        method: 'POST',
        headers: { cookie: cookies, 'user-agent': UA, 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', 'x-requested-with': 'XMLHttpRequest',
          accept: 'application/json, text/javascript, */*; q=0.01', origin: FRAGMENT, referer: `${FRAGMENT}/${PAGES[kind]}` },
        body: new URLSearchParams({ ...params, method }).toString(),
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) { throw new FragmentError('network', 'Fragment недоступен: ' + (error as Error).message); }
    const text = await res.text();
    let data: Record<string, unknown>;
    try { data = JSON.parse(text); } catch { hashes.delete(kind); throw new FragmentError(res.status === 403 || res.status === 401 ? 'login' : 'format', `Fragment ответил не JSON (${res.status})`); }
    if (data.error) {
      const msg = String(data.error);
      hashes.delete(kind);
      if (/log ?in|auth|session|access denied|connect.*wallet|wallet.*connect/i.test(msg)) throw new FragmentError('login', 'Fragment: ' + msg);
      if (/not found|no telegram user|invalid user|can.?t be|cannot be|unavailable for/i.test(msg)) throw new FragmentError('recipient', 'Fragment: ' + msg);
      if (/limit|too many|kyc|verif/i.test(msg)) throw new FragmentError('limit', 'Fragment: ' + msg);
      throw new FragmentError('fragment', 'Fragment: ' + msg);
    }
    return data as T;
  }

  return {
    async check() { hashes.clear(); await hashFor('stars'); },
    async quote(kind, username, units) {
      const query = username.replace(/^@/, '');
      const unitKey = kind === 'stars' ? 'quantity' : 'months';
      const found = await call<{ found?: { recipient?: string; name?: string } }>(kind,
        kind === 'stars' ? 'searchStarsRecipient' : 'searchPremiumGiftRecipient', { query, [unitKey]: String(units) });
      const recipient = found.found?.recipient;
      if (!recipient) throw new FragmentError('recipient', `Fragment не нашёл @${query}`);
      const init = await call<{ req_id?: string }>(kind, kind === 'stars' ? 'initBuyStarsRequest' : 'initGiftPremiumRequest', { recipient, [unitKey]: String(units) });
      if (!init.req_id) throw new FragmentError('format', 'Fragment не вернул номер заявки');
      const link = await call<{ transaction?: { validUntil?: number; messages?: { address?: string; amount?: string; payload?: string; stateInit?: string }[] } }>(kind,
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
    account() {
      return { address: raw, chain: '-239', publicKey: keys.publicKey.toString('hex'),
        walletStateInit: beginCell().store(storeStateInit(contract.init)).endCell().toBoc().toString('base64') };
    },
  };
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
