/** Уведомления через бота. Без токена (локально) просто пишем в лог. */
export type Notifier = {
  topupSubmitted(topupId: string): Promise<void>;
  topupReviewed(topupId: string): Promise<void>;
  orderCreated(orderId: number): Promise<void>;
  orderUpdated(orderId: number): Promise<void>;
};

export const logNotifier: Notifier = {
  async topupSubmitted(id) { console.log('[notify] topup submitted', id); },
  async topupReviewed(id) { console.log('[notify] topup reviewed', id); },
  async orderCreated(id) { console.log('[notify] order created', id); },
  async orderUpdated(id) { console.log('[notify] order updated', id); },
};

/** Уведомление не должно ломать операцию с деньгами: ошибки только логируем. */
export function safe(task: Promise<void>): void {
  task.catch((error) => console.error('notify failed:', error?.message ?? error));
}
