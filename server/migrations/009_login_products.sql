-- Товары «через вход»: Telegram Premium на 1 месяц и монеты TikTok — продавец входит в аккаунт покупателя.
-- Данные входа хранятся зашифрованными (AES-256-GCM) и стираются после выполнения или отмены заказа и в любом случае через 48 часов.

ALTER TABLE categories DROP CONSTRAINT categories_input_type_check;
ALTER TABLE categories ADD CONSTRAINT categories_input_type_check
  CHECK (input_type IN ('tg_username','game_id','tiktok','steam_login','install_id','none','tg_login','tiktok_login'));

ALTER TABLE orders
  ADD COLUMN secret_box        bytea,          -- пароль (облачный пароль Telegram / пароль TikTok), зашифрован
  ADD COLUMN code_box          bytea,          -- одноразовый код входа, зашифрован
  ADD COLUMN code_requested_at timestamptz,    -- оператор нажал «Запросить код»
  ADD COLUMN code_submitted_at timestamptz,    -- покупатель ввёл код
  ADD COLUMN secret_wiped_at   timestamptz;    -- данные входа стёрты
CREATE INDEX orders_secrets_alive ON orders (created_at) WHERE secret_box IS NOT NULL OR code_box IS NOT NULL;

-- TikTok: монеты покупаются только через вход в аккаунт (по нику их купить нельзя).
UPDATE categories SET input_type='tiktok_login', input_label='Логин TikTok', input_hint='Почта, номер телефона или username, с которым вы входите в TikTok.' WHERE id='tiktok';

-- Telegram Premium на 1 месяц — только через вход (подарком по username продаётся от 3 месяцев).
INSERT INTO categories (id, title, title_tj, subtitle, subtitle_tj, description, icon, layout, input_type, input_label, input_hint, delivery, markup_bps, position, active)
VALUES ('tg-premium-login', 'Telegram Premium · 1 месяц', 'Telegram Premium · 1 моҳ', 'Через вход в аккаунт', 'Тавассути вуруд ба аккаунт',
  'Premium на 1 месяц оформляется через вход в ваш аккаунт: вы указываете номер телефона, оператор запрашивает код — вы вводите его в заказе. Данные входа шифруются и удаляются сразу после выполнения.',
  '/catalog/icons/telegram.webp', 'packages', 'tg_login', 'Номер телефона Telegram', 'В международном формате, например +992 900 12 34 56.', 'manual', 1000, 1, true)
ON CONFLICT (id) DO NOTHING;
INSERT INTO products (category_id, title, title_tj, description, images, units, cost_dirams, price_fixed, active, position, cost_estimated)
VALUES ('tg-premium-login', 'Premium на 1 месяц', 'Premium барои 1 моҳ', 'Telegram Premium на 1 месяц на ваш аккаунт.',
  '["/catalog/telegram-premium/premium-1m.webp"]', 1, 4000, 4900, true, 1, true);
