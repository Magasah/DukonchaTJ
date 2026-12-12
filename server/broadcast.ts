/** Рассылка всем пользователям бота (или по языку). Отправку выполняет бот (bot.ts), здесь — данные и проверки. */
import type { Db } from './db.ts';
import { AppError } from './store.ts';

export type Audience = 'all' | 'ru' | 'tj' | 'en';
const audiences: Audience[] = ['all', 'ru', 'tj', 'en'];
const audienceSql = (a: Audience) => (a === 'all' ? '' : 'AND lang = $1');

/** Текст админа → безопасный HTML для Telegram: всё экранируем, **жирный** и __курсив__ разрешаем. */
export function formatBroadcast(text: string): string {
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return esc.replace(/\*\*([^*\n]{1,300})\*\*/g, '<b>$1</b>').replace(/__([^_\n]{1,300})__/g, '<i>$1</i>');
}

export function validate(input: Record<string, unknown>) {
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text || text.length > 3500) throw new AppError(400, 'text');
  const audience = audiences.includes(input.audience as Audience) ? input.audience as Audience : null;
  if (!audience) throw new AppError(400, 'audience');
  return { text, audience, withButton: input.withButton !== false };
}

export async function audienceSize(db: Db, audience: Audience) {
  const { rows } = await db.query(`SELECT COUNT(*)::int AS n FROM users WHERE NOT bot_blocked AND NOT blocked ${audienceSql(audience)}`, audience === 'all' ? [] : [audience]);
  return rows[0].n as number;
}

export async function createBroadcast(db: Db, adminId: string, input: Record<string, unknown>) {
  const v = validate(input);
  const total = await audienceSize(db, v.audience);
  try {
    const { rows } = await db.query('INSERT INTO broadcasts (text, with_button, audience, total, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [v.text, v.withButton, v.audience, total, adminId]);
    return rows[0];
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw new AppError(409, 'broadcast_running');
    throw error;
  }
}

export async function listBroadcasts(db: Db) {
  return (await db.query('SELECT id, left(text, 200) AS text, audience, status, total, sent, failed, created_at, finished_at FROM broadcasts ORDER BY id DESC LIMIT 30')).rows;
}

export async function stopBroadcast(db: Db, id: number) {
  await db.query("UPDATE broadcasts SET status='stopped', finished_at=now() WHERE id=$1 AND status='sending'", [id]);
}

/** Следующая пачка получателей после cursor. */
export async function nextRecipients(db: Db, b: { audience: Audience; cursor: string | number }, limit = 25) {
  const params: unknown[] = [b.cursor, limit];
  const lang = b.audience === 'all' ? '' : 'AND lang = $3';
  if (b.audience !== 'all') params.push(b.audience);
  return (await db.query(`SELECT id, lang FROM users WHERE id > $1 AND NOT bot_blocked AND NOT blocked ${lang} ORDER BY id LIMIT $2`, params)).rows as { id: string; lang: string }[];
}
