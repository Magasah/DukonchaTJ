/** Уведомления через бота. Без токена (локально) просто пишем в лог. */
export type Notifier = {
  topupSubmitted(topupId: string): Promise<void>;
  topupReviewed(topupId: string): Promise<void>;
  orderCreated(orderId: number): Promise<void>;
  orderUpdated(orderId: number): Promise<void>;
  supportMessage(ticketId: number, text: string): Promise<void>;
  supportPhoto(ticketId: number, webp: Buffer): Promise<void>;
  giveawayWon(userId: string, title: string, prize: string): Promise<void>;
  fixRequested(orderId: number): Promise<void>;   // покупателю: пришлите данные заново
  fixSubmitted(orderId: number): Promise<void>;   // админу: покупатель прислал исправленные данные   // покупателю: выиграл розыгрыш   // админу: фото из чата приложения   // админу: новый вопрос
  supportReply(userId: string, text: string): Promise<void>;        // пользователю: ответ оператора
  balanceAdjusted(userId: string, amount: number, note: string): Promise<void>;
  reviewCreated(reviewId: number): Promise<void>;
  broadcastQueued(broadcastId: number): Promise<void>;                          // запустить рассылку
  broadcastTest(adminId: string, text: string, withButton: boolean): Promise<void>; // пробная — только себе
  serverError(text: string): Promise<void>;                                       // админу: сбой на сервере
  codeRequested(orderId: number): Promise<void>;                                  // покупателю: введите код входа
  codeSubmitted(orderId: number, code: string): Promise<void>;                    // админу: код пришёл (сообщение само удалится)
  orderReady(orderId: number): Promise<void>;                                     // админу: покупатель в игре и готов принять
};

export const logNotifier: Notifier = {
  async topupSubmitted(id) { console.log('[notify] topup submitted', id); },
  async topupReviewed(id) { console.log('[notify] topup reviewed', id); },
  async orderCreated(id) { console.log('[notify] order created', id); },
  async orderUpdated(id) { console.log('[notify] order updated', id); },
  async supportMessage(id) { console.log('[notify] support message in ticket', id); },
  async supportPhoto(id) { console.log('[notify] support photo in ticket', id); },
  async giveawayWon(userId) { console.log('[notify] giveaway won by', userId); },
  async fixRequested(id) { console.log('[notify] fix requested', id); },
  async fixSubmitted(id) { console.log('[notify] fix submitted', id); },
  async supportReply(userId) { console.log('[notify] support reply to', userId); },
  async balanceAdjusted(userId, amount) { console.log('[notify] balance adjusted', userId, amount); },
  async reviewCreated(id) { console.log('[notify] review', id); },
  async broadcastQueued(id) { console.log('[notify] broadcast queued (нет бота — не отправится)', id); },
  async broadcastTest(adminId) { console.log('[notify] broadcast test to', adminId); },
  async serverError(text) { console.error('[notify] server error', text); },
  async codeRequested(id) { console.log('[notify] code requested for order', id); },
  async codeSubmitted(id) { console.log('[notify] code submitted for order', id); },   // сам код в лог не пишем
  async orderReady(id) { console.log('[notify] buyer ready in game, order', id); },
};

/** Уведомление не должно ломать операцию с деньгами: ошибки только логируем. */
export function safe(task: Promise<void>): void {
  task.catch((error) => console.error('notify failed:', error?.message ?? error));
}
