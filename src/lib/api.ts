import { tg } from './telegram';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly data: Record<string, unknown>;
  constructor(status: number, code: string, data: Record<string, unknown> = {}) {
    super(code); this.status = status; this.code = code; this.data = data;
  }
}

const TOKEN_KEY = 'dk-session';

/**
 * Запрос с повтором, если сервер ответил «занято» (503 busy). Такой ответ сервер даёт ДО выполнения запроса,
 * поэтому повтор безопасен для любого метода. Ждём, сколько просит Retry-After (не больше 3 с), до 2 повторов.
 */
async function send(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, init);
    if (res.status !== 503 || attempt >= 2) return res;
    const busy = await res.clone().json().then((d) => d?.error === 'busy').catch(() => false);
    if (!busy) return res;   // «техработы» и прочее — не повторяем
    const wait = Math.min(3, Number(res.headers.get('retry-after')) || 1) * 1000 * (attempt + 1) / 2 + Math.random() * 300;
    await new Promise((r) => setTimeout(r, wait));
  }
}
let token: string | null = null;
let authPromise: Promise<string> | null = null;

function stored(): string | null { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } }
function store(value: string | null) { try { value ? localStorage.setItem(TOKEN_KEY, value) : localStorage.removeItem(TOKEN_KEY); } catch { /* приватный режим */ } }

/** Вход: подписанные данные Telegram → токен на 7 дней. Если initData устарели, используем сохранённый токен. */
async function authenticate(force = false): Promise<string> {
  if (token && !force) return token;
  authPromise ??= (async () => {
    try {
      const res = await send('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ initData: tg?.initData ?? '' }) });
      if (res.ok) { token = (await res.json()).token as string; store(token); return token; }
      const saved = stored();
      if (saved && !force) { token = saved; return saved; }
      throw new ApiError(401, 'auth');
    } catch (error) {
      if (error instanceof ApiError) throw error;
      const saved = stored();
      if (saved) { token = saved; return saved; }
      throw new ApiError(0, 'network');
    } finally { authPromise = null; }
  })();
  return authPromise;
}

/** Подтверждение 2FA админа: живёт 12 часов, хранится только до закрытия Mini App (sessionStorage). */
const PROOF_KEY = 'dk-admin-proof';
export function setAdminProof(value: string | null) { try { value ? sessionStorage.setItem(PROOF_KEY, value) : sessionStorage.removeItem(PROOF_KEY); } catch { /* ignore */ } }
function adminProof(): string | null { try { return sessionStorage.getItem(PROOF_KEY); } catch { return null; } }

export async function api<T>(path: string, init: { method?: string; body?: unknown; raw?: Blob } = {}, retried = false): Promise<T> {
  const session = await authenticate();
  const headers: Record<string, string> = { authorization: 'Bearer ' + session };
  if (path.startsWith('/admin')) { const proof = adminProof(); if (proof) headers['x-admin-proof'] = proof; }
  let body: BodyInit | undefined;
  if (init.raw) { headers['content-type'] = init.raw.type || 'image/jpeg'; body = init.raw; }
  else if (init.body !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(init.body); }
  let res: Response;
  try {
    res = await send('/api' + path, { method: init.method ?? (body ? 'POST' : 'GET'), headers, body });
  } catch {
    throw new ApiError(0, 'network');
  }
  if (res.status === 401 && !retried) {
    token = null; store(null);
    await authenticate(true);
    return api<T>(path, init, true);
  }
  const data = res.headers.get('content-type')?.includes('json') ? await res.json().catch(() => ({})) : {};
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'server', data);
  return data as T;
}

/** Картинка чека с авторизацией → objectURL. */
export async function imageUrl(path: string): Promise<string> {
  const session = await authenticate();
  const proof = adminProof();
  const res = await send('/api' + path, { headers: { authorization: 'Bearer ' + session, ...(proof ? { 'x-admin-proof': proof } : {}) } });
  if (!res.ok) throw new ApiError(res.status, 'image');
  return URL.createObjectURL(await res.blob());
}

export const newKey = () => crypto.randomUUID?.() ?? 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16));
