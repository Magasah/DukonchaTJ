-- Курс: авто (Alif, курс продажи + запас) или вручную. Хранится в settings под ключом 'rate'.
INSERT INTO settings (key, value) VALUES ('rate', '{"mode":"auto","safetyBps":100,"last":null}') ON CONFLICT (key) DO NOTHING;

-- Товары с ценами TAJSEL, но без известной закупки: закупка примерная (цена ÷ 1,15), админ уточняет.
ALTER TABLE products ADD COLUMN cost_estimated BOOLEAN NOT NULL DEFAULT false;
UPDATE products SET cost_dirams = CEIL(price_fixed / 1.15), cost_estimated = true, active = true
WHERE category_id IN ('tiktok','nft','cpm2') AND cost_kop IS NULL AND cost_dirams IS NULL AND price_fixed IS NOT NULL AND NOT archived;

-- Поддержка из Telegram-чата бота: откуда пришло сообщение.
ALTER TABLE support_messages ADD COLUMN source TEXT NOT NULL DEFAULT 'app' CHECK (source IN ('app','telegram'));
ALTER TABLE support_messages ADD COLUMN has_photo BOOLEAN NOT NULL DEFAULT false;
