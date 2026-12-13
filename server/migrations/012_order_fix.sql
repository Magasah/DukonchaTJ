-- Оператор просит покупателя исправить данные заказа (неверный логин/пароль, ID, ник).
-- Покупатель вводит новые данные прямо в заказе. Нет ответа 24 часа — заказ отменяется с возвратом денег (jobs.ts).
ALTER TABLE orders
  ADD COLUMN fix_requested_at TIMESTAMPTZ,
  ADD COLUMN fix_requested_by BIGINT,
  ADD COLUMN fix_reason       TEXT NOT NULL DEFAULT '',
  ADD COLUMN fix_submitted_at TIMESTAMPTZ,
  ADD COLUMN fix_count        INTEGER NOT NULL DEFAULT 0 CHECK (fix_count <= 10);
CREATE INDEX orders_fix_waiting ON orders (fix_requested_at) WHERE fix_requested_at IS NOT NULL AND fix_submitted_at IS NULL AND status IN ('paid','processing');
