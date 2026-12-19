/**
 * Автовыдача Stars / Premium через Fragment.
 *
 * Режимы (отдельно для Stars и Premium, меняются в админке):
 *   off  — как раньше, всё руками;
 *   semi — бот сам узнаёт цену у Fragment и показывает админу «⚡ Оплатить»; платит только после нажатия;
 *   auto — платит сам сразу после заказа (в пределах лимитов).
 *
 * Защиты от потери денег:
 *  • одна строка fragment_jobs на заказ (PRIMARY KEY) — второй платёж по заказу невозможен;
 *  • «захват» платежа — условный UPDATE под advisory-lock: двойное нажатие / два сервера → платит один;
 *  • в полёте всегда не больше одного перевода (кошелёк один, seqno общий);
 *  • подписанный перевод сохраняется в базу ДО отправки в сеть; после сбоя сервер досылает тот же самый перевод,
 *    а не подписывает новый; если seqno сдвинулся, а нашего перевода нет — статус unknown, больше не платим сами;
 *  • маржа: себестоимость по Fragment (TON → RUB → TJS) не выше цены заказа, иначе — вручную;
 *  • лимиты: на заказ, на сутки, неприкосновенный остаток на кошельке;
 *  • оплаченный заказ нельзя отменить с возвратом денег (setOrderStatus → 409 autopaid).
 */
import type { Db } from './db.ts';
import { tx } from './db.ts';
import { AppError, getPricing, setOrderStatus } from './store.ts';
import { FragmentError, type AutoKind, type FragmentClient, type Quote, type TonWallet } from './fragment.ts';

export type AutoMode = 'off' | 'semi' | 'auto';
export type AutoSettings = { stars: AutoMode; premium: AutoMode; maxOrderMilli: number; maxDayMilli: number; reserveMilli: number; minMargin: number };
export const defaultAutoSettings: AutoSettings = { stars: 'semi', premium: 'semi', maxOrderMilli: 15_000, maxDayMilli: 100_000, reserveMilli: 300, minMargin: 0 };

export type AutoHooks = {
  changed(orderId: number): Promise<void>;            // обновить карточку заказа у админов
  orderUpdated(orderId: number): Promise<void>;       // статус заказа сменился — карточки + сообщение покупателю
  alert(text: string, key?: string): Promise<void>;   // админам: проблема (с ключом — не чаще раза в час)
};

export type AutoDeps = {
  fragment: FragmentClient;
  wallet: TonWallet;
  tonRubMicro: () => Promise<bigint>;   // рублей (в миллионных) за 1 TON
  hooks: AutoHooks;
  now?: () => number;                   // мс; в тестах — подменяем
  confirmPollMs?: number;               // 0 — не ждать подтверждения в фоне (тесты вызывают recover сами)
};

const GAS_NANO = 50_000_000n;           // запас на комиссию сети 0,05 TON
const MSG_TTL = 300;                    // подписанный перевод действует 5 минут
const LOCK = 7_340_001;                 // ключ pg_advisory_xact_lock для «кошелька»
export const nanoToMilli = (n: bigint) => Number(n / 1_000_000n);
export const fmtTon = (nano: bigint | string | number) => {
  const n = BigInt(nano);
  const whole = n / 1_000_000_000n;
  const frac = (n % 1_000_000_000n).toString().padStart(9, '0').slice(0, 3).replace(/0+$/, '');
  return `${whole}${frac ? ',' + frac : ''} TON`;
};

/** Себестоимость в дирамах: nanoTON × (₽ за TON) × (сомони за ₽) — всё целыми, округление вверх. */
export function tonCostDirams(tonNano: bigint, tonRubMicro: bigint, rateMicro: number): number {
  const num = tonNano * tonRubMicro * BigInt(rateMicro);
  const den = 10n ** 19n;   // 1e9 (nano) × 1e6 (₽ micro) × 1e6 (TJS micro) / 100 (дирамы)
  return Number((num + den - 1n) / den);
}

const MODES = new Set<AutoMode>(['off', 'semi', 'auto']);
export function cleanAutoSettings(v: Partial<AutoSettings> | undefined): AutoSettings | null {
  const s = { ...defaultAutoSettings, ...(v ?? {}) };
  const int = (x: unknown, lo: number, hi: number) => Number.isSafeInteger(x) && (x as number) >= lo && (x as number) <= hi;
  if (!MODES.has(s.stars) || !MODES.has(s.premium)) return null;
  if (!int(s.maxOrderMilli, 100, 1_000_000) || !int(s.maxDayMilli, 100, 10_000_000) || !int(s.reserveMilli, 0, 1_000_000) || !int(s.minMargin, 0, 10_000_000)) return null;
  if (s.maxOrderMilli > s.maxDayMilli) return null;
  return { stars: s.stars, premium: s.premium, maxOrderMilli: s.maxOrderMilli, maxDayMilli: s.maxDayMilli, reserveMilli: s.reserveMilli, minMargin: s.minMargin };
}

export async function getAutoSettings(db: Db): Promise<AutoSettings> {
  const row = (await db.query("SELECT value FROM settings WHERE key='autodelivery'")).rows[0];
  return cleanAutoSettings(row?.value) ?? defaultAutoSettings;
}

export async function saveAutoSettings(db: Db, input: unknown): Promise<AutoSettings> {
  const value = cleanAutoSettings(input as Partial<AutoSettings>);
  if (!value) throw new AppError(400, 'settings');
  await db.query(`INSERT INTO settings (key, value) VALUES ('autodelivery', $1)
    ON CONFLICT (key) DO UPDATE SET value=$1, version=settings.version+1, updated_at=now()`, [value]);
  return value;
}

/** Строки для админки и карточки бота. Секретов (boc, payload) не отдаём. */
export async function autoJob(db: Db, orderId: number) {
  return (await db.query(`SELECT order_id, kind, status, recipient_name, ton_nano, cost_dirams, profit_dirams, tx_hash, error, attempts, sent_at, updated_at
    FROM fragment_jobs WHERE order_id=$1`, [orderId])).rows[0] ?? null;
}

export type AutoDelivery = ReturnType<typeof createAutoDelivery>;

export function createAutoDelivery(db: Db, deps: AutoDeps) {
  const now = deps.now ?? Date.now;
  const unix = () => Math.floor(now() / 1000);
  const { fragment, wallet, hooks } = deps;
  const safe = (p: Promise<unknown>) => { p.catch((e) => console.error('[auto]', (e as Error).message)); };

  async function setJob(orderId: number, fields: Record<string, unknown>, whereStatus?: string[]) {
    const keys = Object.keys(fields);
    const sets = keys.map((k, i) => `${k}=$${i + 2}`).join(', ');
    const params: unknown[] = [orderId, ...keys.map((k) => fields[k])];
    let cond = '';
    if (whereStatus) { params.push(whereStatus); cond = ` AND status = ANY($${params.length})`; }
    const res = await db.query(`UPDATE fragment_jobs SET ${sets}, updated_at=now() WHERE order_id=$1${cond} RETURNING *`, params);
    return res.rows[0] ?? null;
  }

  /** Цена у Fragment + проверка маржи. Возвращает поля для записи в fragment_jobs. */
  async function priceFor(order: { kind: AutoKind; recipient: string; units: number; price: number; bank_fee: number }) {
    const quote = await fragment.quote(order.kind, order.recipient, order.units);
    const settings = await getAutoSettings(db);
    const pricing = await getPricing(db);
    const cost = tonCostDirams(quote.tonNano, await deps.tonRubMicro(), pricing.rateMicro);
    const profit = order.price - order.bank_fee - cost;
    const fields = {
      req_id: quote.reqId, recipient_name: quote.recipientName.slice(0, 100), dest: quote.dest, ton_nano: quote.tonNano.toString(),
      payload: quote.payload, quote_until: new Date(quote.validUntil * 1000), quoted_at: new Date(now()), cost_dirams: cost, profit_dirams: profit, error: '',
    };
    let problem = '';
    if (profit < settings.minMargin) problem = `Невыгодно: Fragment просит ${fmtTon(quote.tonNano)} ≈ ${(cost / 100).toFixed(2)} TJS, прибыль ${(profit / 100).toFixed(2)} TJS`;
    else if (quote.tonNano > BigInt(settings.maxOrderMilli) * 1_000_000n) problem = `Сумма ${fmtTon(quote.tonNano)} больше лимита на заказ`;
    return { quote, fields, problem };
  }

  function explain(error: unknown) {
    if (error instanceof FragmentError) {
      if (error.code === 'telegram') { safe(hooks.alert('⚠️ Fragment: бот сам вошёл кошельком, но Fragment просит ещё вход Telegram. Обновите FRAGMENT_COOKIES один раз (Cookie-Editor → Export → Header String).', 'telegram')); return 'Нужен вход Telegram на Fragment'; }
      if (error.code === 'login' || error.code === 'blocked') { safe(hooks.alert(`⚠️ Fragment: ${error.message}. Бот пробовал войти заново сам — не вышло. Подробности в Админке → Автовыдача → «Проверить вход».`, 'login')); return error.message; }
      if (error.code === 'recipient') return 'Fragment не нашёл получателя — проверьте username';
      return error.message.slice(0, 300);
    }
    return 'Ошибка: ' + String((error as Error)?.message ?? error).slice(0, 280);
  }

  async function loadOrder(orderId: number) {
    return (await db.query('SELECT id, kind, units, recipient, price, bank_fee, status FROM orders WHERE id=$1', [orderId])).rows[0] ?? null;
  }

  /** Новый заказ Stars/Premium: узнаём цену; в «авто» — сразу платим. */
  async function onOrder(orderId: number) {
    const order = await loadOrder(orderId);
    if (!order || (order.kind !== 'stars' && order.kind !== 'premium') || order.status !== 'paid') return;
    const settings = await getAutoSettings(db);
    const mode = settings[order.kind as AutoKind];
    if (mode === 'off') return;
    const created = await db.query("INSERT INTO fragment_jobs (order_id, kind, status) VALUES ($1,$2,'quoting') ON CONFLICT DO NOTHING RETURNING order_id", [orderId, order.kind]);
    if (!created.rows[0]) return;
    await quoteJob(order, mode);
  }

  async function quoteJob(order: { id: number; kind: AutoKind; recipient: string; units: number; price: number; bank_fee: number }, mode: AutoMode) {
    try {
      const { fields, problem } = await priceFor(order);
      if (problem) {
        await setJob(order.id, { ...fields, status: 'manual', error: problem }, ['quoting']);
        await hooks.changed(order.id);
        return;
      }
      await setJob(order.id, { ...fields, status: 'quoted' }, ['quoting']);
      await hooks.changed(order.id);
      if (mode === 'auto') await pay(order.id, '').catch(async (e) => { if (!(e instanceof AppError)) throw e; });
    } catch (error) {
      await setJob(order.id, { status: 'manual', error: explain(error) }, ['quoting']);
      await hooks.changed(order.id);
    }
  }

  /** «⚡ Оплатить». adminId пустой — платит автомат. */
  async function pay(orderId: number, adminId: string) {
    // 1) захват: под замком «кошелька», только если нет другого перевода в полёте и заказ ещё ждёт выдачи
    const claimed = await tx(db, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
      const order = (await client.query('SELECT status FROM orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0];
      if (!order) throw new AppError(404, 'missing');
      const job = (await client.query('SELECT status FROM fragment_jobs WHERE order_id=$1 FOR UPDATE', [orderId])).rows[0];
      if (!job) throw new AppError(404, 'no_job');
      if (!['quoted', 'failed'].includes(job.status)) throw new AppError(409, 'job_state', { status: job.status });
      if (!['paid', 'processing'].includes(order.status)) return 'closed' as const;
      const busy = (await client.query("SELECT order_id FROM fragment_jobs WHERE status IN ('paying','sent') AND order_id<>$1 LIMIT 1", [orderId])).rows[0];
      if (busy) throw new AppError(409, 'wallet_busy', { orderId: busy.order_id });
      await client.query("UPDATE fragment_jobs SET status='paying', attempts=attempts+1, paid_by=$2, error='', updated_at=now() WHERE order_id=$1", [orderId, adminId || null]);
      return true;
    });
    if (claimed === 'closed') {
      await setJob(orderId, { status: 'manual', error: 'Заказ уже закрыт' }, ['quoted', 'failed']);
      await hooks.changed(orderId);
      throw new AppError(409, 'order_closed');
    }
    await hooks.changed(orderId);

    const fail = async (text: string, status: 'failed' | 'manual' = 'failed') => {
      await setJob(orderId, { status, error: text.slice(0, 300) }, ['paying']);
      await hooks.changed(orderId);
      return { status, error: text };
    };

    // 2) свежая цена (заявка Fragment живёт недолго) и проверки
    let job = (await db.query('SELECT * FROM fragment_jobs WHERE order_id=$1', [orderId])).rows[0];
    const settings = await getAutoSettings(db);
    try {
      const stale = !job.quote_until || new Date(job.quote_until).getTime() - now() < 90_000 || now() - new Date(job.quoted_at ?? 0).getTime() > 120_000;
      if (stale || !job.payload) {
        const order = await loadOrder(orderId);
        const { fields, problem } = await priceFor(order);
        if (problem) return await fail(problem, 'manual');
        job = await setJob(orderId, fields, ['paying']);
        if (!job) return null;
      }
    } catch (error) {
      return await fail(explain(error));
    }
    const tonNano = BigInt(job.ton_nano);
    if (tonNano > BigInt(settings.maxOrderMilli) * 1_000_000n) return await fail(`Сумма ${fmtTon(tonNano)} больше лимита на заказ`, 'manual');
    const spent = BigInt((await db.query(`SELECT COALESCE(SUM(ton_nano),0)::text AS s FROM fragment_jobs
      WHERE status IN ('sent','confirmed','unknown') AND sent_at > now() - interval '24 hours'`)).rows[0].s);
    if (spent + tonNano > BigInt(settings.maxDayMilli) * 1_000_000n) {
      safe(hooks.alert(`⚠️ Автовыдача: дневной лимит ${settings.maxDayMilli / 1000} TON исчерпан. Заказы ждут ручной выдачи или повышения лимита.`, 'daylimit'));
      return await fail('Дневной лимит TON исчерпан');
    }
    let seqno: number;
    try {
      const balance = await wallet.balance();
      if (balance < tonNano + GAS_NANO + BigInt(settings.reserveMilli) * 1_000_000n) {
        safe(hooks.alert(`⚠️ Автовыдача: на кошельке ${fmtTon(balance)} — мало. Пополните ${wallet.address}`, 'balance'));
        return await fail(`Мало TON на кошельке (${fmtTon(balance)})`);
      }
      seqno = await wallet.seqno();
    } catch (error) {
      return await fail('Сеть TON недоступна: ' + (error as Error).message);
    }

    // 3) заказ «в работе» — покупатель видит движение; отменить с возвратом его теперь нельзя
    try { const r = await setOrderStatus(db, orderId, adminId, 'processing'); if (r.changed) safe(hooks.orderUpdated(orderId)); } catch { /* уже processing */ }

    // 4) подпись → сохранить ДО отправки → отправить
    const quote: Quote = { reqId: job.req_id, recipientName: job.recipient_name, dest: job.dest, tonNano, payload: job.payload, validUntil: 0 };
    const expiresAt = unix() + MSG_TTL;
    const signed = await wallet.sign(quote, seqno, expiresAt);
    const saved = await setJob(orderId, { status: 'sent', seqno: signed.seqno, boc: signed.boc, msg_expires_at: new Date(expiresAt * 1000), sent_at: new Date(now()) }, ['paying']);
    if (!saved) return null;
    await hooks.changed(orderId);
    try { await wallet.broadcast(signed.boc); }
    catch (error) { console.error('[auto] broadcast', orderId, (error as Error).message); /* recover() дошлёт тот же перевод */ }
    if (deps.confirmPollMs) watch(orderId, 0);
    return { status: 'sent' as const };
  }

  function watch(orderId: number, tries: number) {
    setTimeout(() => {
      checkSent(orderId).then((st) => { if (st === 'sent' && tries < 15) watch(orderId, tries + 1); })
        .catch((e) => console.error('[auto] watch', (e as Error).message));
    }, deps.confirmPollMs);
  }

  async function confirm(orderId: number, txHash: string) {
    const job = await setJob(orderId, { status: 'confirmed', tx_hash: txHash, error: '' }, ['sent', 'unknown']);
    if (!job) return;
    const delivery = `Выдано автоматически через Fragment${job.recipient_name ? ' · ' + job.recipient_name : ''} · tx ${txHash.slice(0, 16)}`;
    try { await setOrderStatus(db, orderId, String(job.paid_by ?? ''), 'done', '', delivery); }
    catch (error) { safe(hooks.alert(`⚠️ Заказ #${orderId} оплачен в Fragment, но не закрылся: ${(error as Error).message}. Закройте вручную.`)); }
    await hooks.orderUpdated(orderId);
  }

  /** Проверка отправленного перевода. Возвращает новый статус. */
  async function checkSent(orderId: number): Promise<string> {
    const job = (await db.query("SELECT * FROM fragment_jobs WHERE order_id=$1", [orderId])).rows[0];
    if (!job || (job.status !== 'sent' && job.status !== 'unknown')) return job?.status ?? 'missing';
    const since = Math.floor(new Date(job.sent_at).getTime() / 1000);
    const hash = await wallet.findTransfer(job.dest, BigInt(job.ton_nano), job.payload, since);
    if (hash) { await confirm(orderId, hash); return 'confirmed'; }
    if (job.status === 'unknown') return 'unknown';
    const seqno = await wallet.seqno();
    const expires = Math.floor(new Date(job.msg_expires_at).getTime() / 1000);
    if (seqno === job.seqno) {
      if (unix() < expires) { await wallet.broadcast(job.boc).catch(() => {}); return 'sent'; }
      if (unix() > expires + 60) {
        // перевод истёк, не исполнившись: seqno не сдвинулся — деньги точно не ушли
        await setJob(orderId, { status: 'failed', error: 'Перевод не прошёл в сеть (истёк). Деньги не списаны — можно оплатить снова.' }, ['sent']);
        await hooks.changed(orderId);
        return 'failed';
      }
      return 'sent';
    }
    // seqno сдвинулся, а нашего перевода в истории нет — ждём индексатор до 5 минут, потом только руками
    if (unix() - since > 300) {
      await setJob(orderId, { status: 'unknown', error: 'Кошелёк отправил перевод, но в истории его не видно. Проверьте в Tonkeeper; повторно автомат не платит.' }, ['sent']);
      safe(hooks.alert(`⚠️ Заказ #${orderId}: перевод в Fragment не подтверждён. Проверьте в Tonkeeper и выдайте/закройте вручную.`));
      await hooks.changed(orderId);
      return 'unknown';
    }
    return 'sent';
  }

  /** Каждую минуту: зависшие задачи, отправленные переводы, очередь «авто», пропущенные заказы. */
  async function recover() {
    await db.query("UPDATE fragment_jobs SET status='manual', error='Fragment не ответил', updated_at=now() WHERE status='quoting' AND updated_at < now() - interval '3 minutes'");
    await db.query("UPDATE fragment_jobs SET status='failed', error='Оплата прервана до отправки — деньги не ушли', updated_at=now() WHERE status='paying' AND updated_at < now() - interval '2 minutes'");
    for (const row of (await db.query("SELECT order_id FROM fragment_jobs WHERE status IN ('sent','unknown') ORDER BY sent_at LIMIT 10")).rows) {
      await checkSent(row.order_id).catch((e) => console.error('[auto] check', row.order_id, (e as Error).message));
    }
    const settings = await getAutoSettings(db);
    const kinds = (['stars', 'premium'] as AutoKind[]).filter((k) => settings[k] !== 'off');
    if (!kinds.length) return;
    // заказы, по которым задача не создалась (рестарт сервера) — за последний час
    for (const row of (await db.query(`SELECT o.id FROM orders o LEFT JOIN fragment_jobs j ON j.order_id=o.id
      WHERE j.order_id IS NULL AND o.status='paid' AND o.kind = ANY($1) AND o.created_at > now() - interval '1 hour' ORDER BY o.id LIMIT 5`, [kinds])).rows) {
      await onOrder(row.id).catch((e) => console.error('[auto] onOrder', (e as Error).message));
    }
    const autoKinds = kinds.filter((k) => settings[k] === 'auto');
    if (!autoKinds.length) return;
    const nextJob = (await db.query(`SELECT order_id FROM fragment_jobs WHERE status='quoted' AND kind = ANY($1)
      AND NOT EXISTS (SELECT 1 FROM fragment_jobs WHERE status IN ('paying','sent')) ORDER BY created_at LIMIT 1`, [autoKinds])).rows[0];
    if (nextJob) await pay(nextJob.order_id, '').catch((e) => { if (!(e instanceof AppError)) console.error('[auto] pay', (e as Error).message); });
  }

  /** «✋ Вручную» — автомат больше не трогает заказ. */
  async function toManual(orderId: number) {
    const job = await setJob(orderId, { status: 'manual', error: 'Передано вручную' }, ['quoted', 'failed']);
    if (!job) throw new AppError(409, 'job_state');
    await hooks.changed(orderId);
  }

  /** «🔄 Ещё раз» — новая цена у Fragment (после ошибки или ручного режима, если денег не отправляли). */
  async function retry(orderId: number) {
    const order = await loadOrder(orderId);
    if (!order || !['paid', 'processing'].includes(order.status)) throw new AppError(409, 'order_closed');
    const job = await setJob(orderId, { status: 'quoting', error: '' }, ['failed', 'manual']);
    if (!job) {
      const created = await db.query("INSERT INTO fragment_jobs (order_id, kind, status) VALUES ($1,$2,'quoting') ON CONFLICT DO NOTHING RETURNING order_id", [orderId, order.kind]);
      if (!created.rows[0]) throw new AppError(409, 'job_state');
    }
    await quoteJob(order, 'semi');
  }

  async function status() {
    const settings = await getAutoSettings(db);
    const day = (await db.query(`SELECT COALESCE(SUM(ton_nano),0)::text AS s FROM fragment_jobs
      WHERE status IN ('sent','confirmed','unknown') AND sent_at > now() - interval '24 hours'`)).rows[0].s;
    let balance: string | null = null; let error = '';
    try { balance = (await wallet.balance()).toString(); } catch (e) { error = (e as Error).message; }
    const jobs = (await db.query(`SELECT j.order_id, j.kind, j.status, j.recipient_name, j.ton_nano, j.cost_dirams, j.profit_dirams, j.tx_hash, j.error, j.updated_at,
      o.units, o.recipient, o.price FROM fragment_jobs j JOIN orders o ON o.id=j.order_id ORDER BY j.updated_at DESC LIMIT 30`)).rows;
    return { enabled: true, address: wallet.address, version: wallet.version, balance, spentToday: day, settings, jobs, error };
  }

  async function checkLogin() {
    try { const r = await fragment.check(); return { ok: true as const, ...r }; }
    catch (error) { return { ok: false as const, error: explain(error) }; }
  }

  return { onOrder, pay, toManual, retry, recover, checkSent, status, checkLogin };
}
