-- Каталог: категории (игры/сервисы) и товары (пакеты и штучные лоты).
-- Цена считается на сервере из закупки (₽ или TJS) + наценка, не ниже закупки + комиссии + минимальной прибыли.

CREATE TABLE categories (
  id          TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9-]{2,32}$'),
  title       TEXT NOT NULL,
  title_tj    TEXT NOT NULL DEFAULT '',
  subtitle    TEXT NOT NULL DEFAULT '',
  subtitle_tj TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  icon        TEXT NOT NULL DEFAULT '',
  layout      TEXT NOT NULL DEFAULT 'packages' CHECK (layout IN ('packages','listings')),
  input_type  TEXT NOT NULL DEFAULT 'game_id' CHECK (input_type IN ('tg_username','game_id','tiktok','steam_login','none')),
  input_label TEXT NOT NULL DEFAULT '',
  input_hint  TEXT NOT NULL DEFAULT '',
  delivery    TEXT NOT NULL DEFAULT 'manual' CHECK (delivery IN ('manual','code')),
  redeem_url  TEXT NOT NULL DEFAULT '',
  markup_bps  INTEGER NOT NULL DEFAULT 800 CHECK (markup_bps BETWEEN 0 AND 50000),
  position    INTEGER NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE products (
  id             SERIAL PRIMARY KEY,
  category_id    TEXT NOT NULL REFERENCES categories(id),
  title          TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  title_tj       TEXT NOT NULL DEFAULT '',
  description    TEXT NOT NULL DEFAULT '',
  description_tj TEXT NOT NULL DEFAULT '',
  images         JSONB NOT NULL DEFAULT '[]',
  units          INTEGER CHECK (units > 0),           -- 100 голды, 500 монет…
  region         TEXT NOT NULL DEFAULT '',
  cost_kop       INTEGER CHECK (cost_kop > 0),        -- закупка в рублях (копейки)
  cost_dirams    INTEGER CHECK (cost_dirams > 0),     -- или закупка в сомони (дирамы)
  markup_bps     INTEGER CHECK (markup_bps BETWEEN 0 AND 50000),  -- пусто = наценка категории
  price_fixed    INTEGER CHECK (price_fixed > 0),     -- своя цена продажи (не ниже минимальной)
  compare_at     INTEGER CHECK (compare_at > 0),      -- старая цена для скидки
  stock          INTEGER CHECK (stock >= 0),          -- пусто = без ограничений
  sold           INTEGER NOT NULL DEFAULT 0,
  active         BOOLEAN NOT NULL DEFAULT true,
  archived       BOOLEAN NOT NULL DEFAULT false,
  position       INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (cost_kop IS NULL OR cost_dirams IS NULL)
);
CREATE INDEX products_category ON products (category_id, position, id) WHERE NOT archived;

ALTER TABLE orders DROP CONSTRAINT orders_kind_check;
ALTER TABLE orders ADD CONSTRAINT orders_kind_check CHECK (kind IN ('stars','premium','steam','product'));
ALTER TABLE orders ADD COLUMN product_id INTEGER REFERENCES products(id);
ALTER TABLE orders ADD COLUMN category_id TEXT REFERENCES categories(id);
ALTER TABLE orders ADD COLUMN restock BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE orders ADD COLUMN delivery TEXT NOT NULL DEFAULT '';     -- код/данные для покупателя (видит только он)
ALTER TABLE orders ADD CONSTRAINT orders_product CHECK ((kind = 'product') = (product_id IS NOT NULL));

INSERT INTO categories (id, title, title_tj, subtitle, subtitle_tj, description, icon, layout, input_type, input_label, input_hint, delivery, redeem_url, markup_bps, position) VALUES
  ('cpm2', 'Car Parking Multiplayer 2', 'Car Parking Multiplayer 2', 'Машины для CPM2', 'Мошинҳо барои CPM2', 'Готовые машины с тюнингом. Передача в игре по вашему ID.', '/catalog/icons/cpm2.webp', 'listings', 'game_id', 'ID игрока в CPM2', 'ID — в профиле игры, только цифры', 'manual', '', 1000, 1),
  ('standoff2', 'Standoff 2', 'Standoff 2', 'Голда', 'Голда', 'Голда на ваш аккаунт по ID игрока.', '/catalog/icons/standoff2.webp', 'packages', 'game_id', 'ID игрока', 'Например, 291757423 — есть в профиле игры', 'manual', '', 800, 2),
  ('roblox', 'Roblox', 'Roblox', 'Robux кодом', 'Robux бо код', 'Подарочный код Robux. Активируйте на roblox.com/redeem.', '/catalog/icons/roblox.webp', 'packages', 'none', '', '', 'code', 'https://www.roblox.com/redeem', 800, 3),
  ('tiktok', 'TikTok', 'TikTok', 'Монеты', 'Тангаҳо', 'Монеты TikTok на ваш аккаунт.', '/catalog/icons/tiktok.webp', 'packages', 'tiktok', 'Логин TikTok', '@username из профиля. Пароль в приложении не спрашиваем — если нужен вход, оператор напишет в чате.', 'manual', '', 1000, 4),
  ('nft', 'NFT-подарки', 'Тӯҳфаҳои NFT', 'Подарки Telegram', 'Тӯҳфаҳои Telegram', 'Коллекционные подарки Telegram. Отправим на ваш username.', '/catalog/nft/jelly-bunny.webp', 'listings', 'tg_username', 'Username в Telegram', 'Подарок придёт на этот аккаунт', 'manual', '', 1000, 5),
  ('pubg', 'PUBG Mobile', 'PUBG Mobile', 'UC', 'UC', 'UC на ваш аккаунт по ID игрока.', '/catalog/icons/pubg-mobile.webp', 'packages', 'game_id', 'ID игрока', 'Только цифры, он под ником в профиле PUBG Mobile', 'manual', '', 800, 6);

INSERT INTO products (category_id, title, title_tj, description, images, units, region, cost_kop, price_fixed, stock, active, position) VALUES
  ('standoff2', '100 голды', '100 голд', '', '["/catalog/standoff2/gold-100.webp"]', 100, '', 18900, NULL, NULL, true, 100),
  ('standoff2', '500 голды', '500 голд', '', '["/catalog/standoff2/gold-500.webp"]', 500, '', 73900, NULL, NULL, true, 500),
  ('standoff2', '1000 голды', '1000 голд', '', '["/catalog/standoff2/gold-1000.webp"]', 1000, '', 129900, NULL, NULL, true, 1000),
  ('standoff2', '3000 голды', '3000 голд', '', '["/catalog/standoff2/gold-3000.webp"]', 3000, '', 285900, NULL, NULL, true, 3000),
  ('roblox', '50 Robux', '50 Robux', '', '["/catalog/roblox/robux-global-50.webp"]', 50, 'Global', 15000, NULL, NULL, true, 50),
  ('roblox', '100 Robux', '100 Robux', '', '["/catalog/roblox/robux-global-100.webp"]', 100, 'Global', 23000, NULL, NULL, true, 100),
  ('roblox', '800 Robux', '800 Robux', '', '["/catalog/roblox/robux-global-800.webp"]', 800, 'Global', 101000, NULL, NULL, true, 800),
  ('roblox', '1 000 Robux', '1 000 Robux', '', '["/catalog/roblox/robux-global-1000.webp"]', 1000, 'Global', 124000, NULL, NULL, true, 1000),
  ('roblox', '1 600 Robux', '1 600 Robux', '', '["/catalog/roblox/robux-global-1600.webp"]', 1600, 'Global', 186000, NULL, NULL, true, 1600),
  ('roblox', '2 000 Robux', '2 000 Robux', '', '["/catalog/roblox/robux-global-2000.webp"]', 2000, 'Global', 223000, NULL, NULL, true, 2000),
  ('roblox', '4 500 Robux', '4 500 Robux', '', '["/catalog/roblox/robux-global-4500.webp"]', 4500, 'Global', 481000, NULL, NULL, true, 4500),
  ('roblox', '10 000 Robux', '10 000 Robux', '', '["/catalog/roblox/robux-global-10000.webp"]', 10000, 'Global', 982000, NULL, NULL, true, 10000),
  ('roblox', '190 Robux · Россия', '190 Robux · Русия', '', '["/catalog/roblox/robux-ru-190.webp"]', 190, 'Россия', 31000, NULL, NULL, true, 100190),
  ('roblox', '400 Robux · Россия', '400 Robux · Русия', '', '["/catalog/roblox/robux-ru-400.webp"]', 400, 'Россия', 58000, NULL, NULL, true, 100400),
  ('roblox', '450 Robux · Россия', '450 Robux · Русия', '', '["/catalog/roblox/robux-ru-450.webp"]', 450, 'Россия', 63000, NULL, NULL, true, 100450),
  ('roblox', '500 Robux · Россия', '500 Robux · Русия', '', '["/catalog/roblox/robux-ru-500.webp"]', 500, 'Россия', 70000, NULL, NULL, true, 100500),
  ('roblox', '550 Robux · Россия', '550 Robux · Русия', '', '["/catalog/roblox/robux-ru-550.webp"]', 550, 'Россия', 84500, NULL, NULL, true, 100550),
  ('roblox', '600 Robux · Россия', '600 Robux · Русия', '', '["/catalog/roblox/robux-ru-600.webp"]', 600, 'Россия', 83000, NULL, NULL, true, 100600),
  ('roblox', '650 Robux · Россия', '650 Robux · Русия', '', '["/catalog/roblox/robux-ru-650.webp"]', 650, 'Россия', 94500, NULL, NULL, true, 100650),
  ('roblox', '710 Robux · Россия', '710 Robux · Русия', '', '["/catalog/roblox/robux-ru-710.webp"]', 710, 'Россия', 99000, NULL, NULL, true, 100710),
  ('roblox', '1 200 Robux · Россия', '1 200 Robux · Русия', '', '["/catalog/roblox/robux-ru-1200.webp"]', 1200, 'Россия', 162000, NULL, NULL, true, 101200),
  ('roblox', '1 350 Robux · Россия', '1 350 Robux · Русия', '', '["/catalog/roblox/robux-ru-1350.webp"]', 1350, 'Россия', 188000, NULL, NULL, true, 101350),
  ('pubg', '60 UC', '60 UC', '', '["/catalog/pubg/uc-60.webp"]', 60, '', 8500, NULL, NULL, true, 60),
  ('pubg', '325 UC', '325 UC', '', '["/catalog/pubg/uc-325.webp"]', 325, '', 42500, NULL, NULL, true, 325),
  ('pubg', '660 UC', '660 UC', '', '["/catalog/pubg/uc-660.webp"]', 660, '', 84900, NULL, NULL, true, 660),
  ('pubg', '1 800 UC', '1 800 UC', '', '["/catalog/pubg/uc-1800.webp"]', 1800, '', 211900, NULL, NULL, true, 1800),
  ('pubg', '3 850 UC', '3 850 UC', '', '["/catalog/pubg/uc-3850.webp"]', 3850, '', 424900, NULL, NULL, true, 3850),
  ('pubg', '8 100 UC', '8 100 UC', '', '["/catalog/pubg/uc-8100.webp"]', 8100, '', 849900, NULL, NULL, true, 8100),
  ('pubg', '16 200 UC', '16 200 UC', '', '["/catalog/pubg/uc-16200.webp"]', 16200, '', 1709900, NULL, NULL, true, 16200),
  ('pubg', '24 300 UC', '24 300 UC', '', '["/catalog/pubg/uc-24300.webp"]', 24300, '', 2559900, NULL, NULL, true, 24300),
  ('pubg', '32 400 UC', '32 400 UC', '', '["/catalog/pubg/uc-32400.webp"]', 32400, '', 3399900, NULL, NULL, true, 32400),
  ('pubg', '40 500 UC', '40 500 UC', '', '["/catalog/pubg/uc-40500.webp"]', 40500, '', 4259900, NULL, NULL, true, 40500),
  ('tiktok', '50 монет', '50 танга', '', '["/catalog/tiktok/coins-50.webp"]', 50, '', NULL, 800, NULL, false, 50),
  ('tiktok', '100 монет', '100 танга', '', '["/catalog/tiktok/coins-100.webp"]', 100, '', NULL, 1300, NULL, false, 100),
  ('tiktok', '200 монет', '200 танга', '', '["/catalog/tiktok/coins-200.webp"]', 200, '', NULL, 2700, NULL, false, 200),
  ('tiktok', '500 монет', '500 танга', '', '["/catalog/tiktok/coins-500.webp"]', 500, '', NULL, 6600, NULL, false, 500),
  ('tiktok', '1000 монет', '1000 танга', '', '["/catalog/tiktok/coins-1000.webp"]', 1000, '', NULL, 11500, NULL, false, 1000),
  ('nft', 'Jelly Bunny · Jevil', 'Jelly Bunny · Jevil', 'Коллекционный подарок Telegram. Отправим на ваш username — вход в аккаунт не нужен.\n\nПроверьте username перед оплатой: подарок, отправленный на чужой аккаунт, вернуть нельзя.', '["/catalog/nft/jelly-bunny.webp"]', NULL, '', NULL, 44000, 1, false, 0),
  ('nft', 'Chill Flame · Ghost Light', 'Chill Flame · Ghost Light', 'Коллекционный подарок Telegram. Отправим на ваш username — вход в аккаунт не нужен.\n\nПроверьте username перед оплатой: подарок, отправленный на чужой аккаунт, вернуть нельзя.', '["/catalog/nft/chill-flame-ghost.webp"]', NULL, '', NULL, 10000, 1, false, 1),
  ('nft', 'Chill Flame · Криптомедведь', 'Chill Flame · Криптомедведь', 'Коллекционный подарок Telegram. Отправим на ваш username — вход в аккаунт не нужен.\n\nПроверьте username перед оплатой: подарок, отправленный на чужой аккаунт, вернуть нельзя.', '["/catalog/nft/chill-flame-bear.webp"]', NULL, '', NULL, 10000, 1, false, 2),
  ('nft', 'Lol Pop · Blood Ember', 'Lol Pop · Blood Ember', 'Коллекционный подарок Telegram. Отправим на ваш username — вход в аккаунт не нужен.\n\nПроверьте username перед оплатой: подарок, отправленный на чужой аккаунт, вернуть нельзя.', '["/catalog/nft/lol-pop.webp"]', NULL, '', NULL, 11500, 1, false, 3),
  ('nft', 'Ice Cream · Чёрный', 'Ice Cream · Чёрный', 'Коллекционный подарок Telegram. Отправим на ваш username — вход в аккаунт не нужен.\n\nПроверьте username перед оплатой: подарок, отправленный на чужой аккаунт, вернуть нельзя.', '["/catalog/nft/ice-cream.webp"]', NULL, '', NULL, 10800, 1, false, 4),
  ('nft', 'Liberty Figure · Amethyst', 'Liberty Figure · Amethyst', 'Коллекционный подарок Telegram. Отправим на ваш username — вход в аккаунт не нужен.\n\nПроверьте username перед оплатой: подарок, отправленный на чужой аккаунт, вернуть нельзя.', '["/catalog/nft/liberty-figure.webp"]', NULL, '', NULL, 13000, 1, false, 5),
  ('cpm2', 'Ferrari F40 PILOT', 'Ferrari F40 PILOT', 'Ferrari F40 в гоночной ливрее PILOT №34.\n\n**Особенности**\n• Синий кузов с гоночными наклейками\n• Белые спортивные диски\n• Красный спортивный салон\n• Внешний вид как на фото\n\n**Как получить**\nУкажите ID игрока. Передача машины — в игре. Обновите игру до последней версии.', '["/catalog/cpm2/f40-1.webp", "/catalog/cpm2/f40-2.webp", "/catalog/cpm2/f40-3.webp"]', NULL, '', NULL, 8000, 1, false, 0);

-- Новый баннер CPM2
INSERT INTO banners (title, subtitle, image, link, season, position) VALUES ('Машины CPM2', 'Готовые авто с тюнингом', '/catalog/cpm2/f40-2.webp', '#/c/cpm2', 'all', 5);
UPDATE products SET description = replace(description, '\n', E'\n');
