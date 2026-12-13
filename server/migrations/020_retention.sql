-- Хранение данных: старые чеки и фото из чата не нужны вечно, а занимают место (и деньги) на сервере.
-- Сами записи остаются (суммы, статусы, отпечатки чеков для поиска повторов) — удаляется только картинка.
ALTER TABLE topups ADD COLUMN receipt_purged_at timestamptz;
ALTER TABLE support_messages ADD COLUMN photo_purged_at timestamptz;
-- Ищем кандидатов на очистку без полного перебора таблиц.
CREATE INDEX topups_receipt_purge ON topups (reviewed_at) WHERE receipt_purged_at IS NULL AND status IN ('approved', 'rejected');
CREATE INDEX support_photo_purge ON support_messages (created_at) WHERE photo IS NOT NULL;
