-- 1) Выдача прямо в игре (CPM2): покупатель жмёт «Я в игре, готов» — оператор сразу получает уведомление с ID.
ALTER TABLE categories ADD COLUMN ingame_handoff BOOLEAN NOT NULL DEFAULT false;
UPDATE categories SET ingame_handoff = true WHERE id = 'cpm2';
ALTER TABLE orders ADD COLUMN ready_at timestamptz;
ALTER TABLE orders ADD COLUMN ready_count INTEGER NOT NULL DEFAULT 0;

-- 2) Брошенное пополнение: заявку создали, чек не загрузили — одно мягкое напоминание от бота.
ALTER TABLE topups ADD COLUMN nudged_at timestamptz;
CREATE INDEX topups_draft_nudge ON topups (created_at) WHERE status = 'draft' AND nudged_at IS NULL;
