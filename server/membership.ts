/**
 * Обязательная подписка на канал. Проверка — через Bot API getChatMember (бот должен быть админом канала).
 * Общая для бота и Mini App: результат хранится в users.channel_member, чтобы не дёргать Telegram на каждый запрос.
 */
import type { Db } from './db.ts';

export type ChatMemberLookup = (channel: string, userId: string) => Promise<{ status: string; is_member?: boolean }>;
export type Membership = {
  check(userId: string, channel: string, force?: boolean): Promise<boolean>;
  /** Подписан ли на любой канал (задания за танга). null — проверить не удалось (бот не админ канала). Без кэша. */
  isMember(channel: string, userId: string): Promise<boolean | null>;
};

const MEMBER = new Set(['creator', 'administrator', 'member']);
const TRUST_YES_MS = 30 * 60_000;   // подписан — перепроверяем раз в 30 минут
const TRUST_NO_MS = 15_000;         // не подписан — смотрим снова почти сразу (вдруг уже подписался)

/**
 * Ошибка Telegram: сетевой сбой (временно, повторяем) или настройка (бот не админ канала — сообщаем админу).
 * grammY: HttpError — сеть/таймаут, GrammyError — ответ Telegram с error_code.
 */
function kind(error: unknown): 'network' | 'setup' | 'user' {
  const e = error as { name?: string; error_code?: number; message?: string; description?: string };
  // Telegram не знает этого человека в канале: он ни разу не был участником, аккаунт удалён или скрыт.
  // Это не поломка настройки, а просто «не подписан» — админа не будим.
  if (e?.error_code === 400 && /PARTICIPANT_ID_INVALID|USER_ID_INVALID|user not found|member not found|PEER_ID_INVALID/i.test(`${e.description ?? ''} ${e.message ?? ''}`)) return 'user';
  if (e?.name === 'GrammyError' || typeof e?.error_code === 'number') return 'setup';
  return 'network';
}

export function createMembership(db: Db, lookup: ChatMemberLookup | null, onError: (message: string) => void = console.warn): Membership {
  const lastAlert = new Map<string, number>();
  let networkFails: number[] = [];
  /** Запрос с одним повтором при сетевом сбое и таймаутом 5 с. */
  async function ask(channel: string, userId: string) {
    for (let attempt = 0; ; attempt++) {
      try {
        const m = await Promise.race([lookup!('@' + channel, userId),
          new Promise<never>((_, reject) => setTimeout(() => reject(Object.assign(new Error('timeout 5s'), { name: 'HttpError' })), 5000).unref?.())]);
        return MEMBER.has(m.status) || (m.status === 'restricted' && m.is_member === true);
      } catch (error) {
        if (kind(error) === 'user') return false;
        if (attempt === 0 && kind(error) === 'network') { await new Promise((r) => setTimeout(r, 400)); continue; }
        throw error;
      }
    }
  }
  /** Сообщаем только о том, что требует действия: настройка — раз в час; сеть — если сбоит долго (5+ раз за 10 минут). */
  function report(channel: string, error: unknown) {
    const now = Date.now();
    if (kind(error) === 'setup') {
      if (now - (lastAlert.get('setup:' + channel) ?? 0) < 3600_000) return;
      lastAlert.set('setup:' + channel, now);
      onError(`бот не может проверить подписку на @${channel}: ${(error as Error).message}. Добавьте бота админом канала (права можно минимальные).`);
      return;
    }
    networkFails = [...networkFails.filter((t) => now - t < 600_000), now];
    if (networkFails.length < 5 || now - (lastAlert.get('network') ?? 0) < 3600_000) return;
    lastAlert.set('network', now);
    onError(`Telegram не отвечает на проверку подписки (${networkFails.length} сбоев за 10 минут): ${(error as Error).message}. Покупателей пока пускаем без проверки.`);
  }
  return {
    async isMember(channel, userId) {
      if (!lookup) return null;
      try { return await ask(channel, userId); }
      catch (error) { report(channel, error); return null; }
    },
    async check(userId, channel, force = false) {
      if (!channel || !lookup) return true;
      if (!force) {
        const row = (await db.query('SELECT channel_member, channel_checked FROM users WHERE id=$1', [userId])).rows[0];
        const age = row?.channel_checked ? Date.now() - new Date(row.channel_checked).getTime() : Infinity;
        if (row?.channel_member === true && age < TRUST_YES_MS) return true;
        if (row?.channel_member === false && age < TRUST_NO_MS) return false;
      }
      let member: boolean;
      try {
        member = await ask(channel, userId);
      } catch (error) {
        // Telegram недоступен или бот не админ: не запираем покупателей. Если раньше знали, что подписан, — так и считаем.
        report(channel, error);
        return true;
      }
      await db.query('UPDATE users SET channel_member=$2, channel_checked=now() WHERE id=$1', [userId, member]);
      return member;
    },
  };
}
