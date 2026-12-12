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

export function createMembership(db: Db, lookup: ChatMemberLookup | null, onError: (message: string) => void = console.warn): Membership {
  let lastError = 0;
  return {
    async isMember(channel, userId) {
      if (!lookup) return null;
      try {
        const m = await lookup('@' + channel, userId);
        return MEMBER.has(m.status) || (m.status === 'restricted' && m.is_member === true);
      } catch (error) {
        onError(`подписку на @${channel} проверить не удалось: ${(error as Error).message}. Сделайте бота админом канала.`);
        return null;
      }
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
        const m = await lookup('@' + channel, userId);
        member = MEMBER.has(m.status) || (m.status === 'restricted' && m.is_member === true);
      } catch (error) {
        // Бот не админ в канале или Telegram недоступен: не запираем всех покупателей из-за настройки, но громко пишем в лог.
        if (Date.now() - lastError > 60_000) { lastError = Date.now(); onError(`подписку проверить не удалось (@${channel}): ${(error as Error).message}. Сделайте бота админом канала.`); }
        return true;
      }
      await db.query('UPDATE users SET channel_member=$2, channel_checked=now() WHERE id=$1', [userId, member]);
      return member;
    },
  };
}
