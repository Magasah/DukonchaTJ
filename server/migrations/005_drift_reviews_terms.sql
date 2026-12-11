-- Поле «ID установки» (Dushanbe Drift выдаёт покупки по ID установки игры).
ALTER TABLE categories DROP CONSTRAINT categories_input_type_check;
ALTER TABLE categories ADD CONSTRAINT categories_input_type_check CHECK (input_type IN ('tg_username','game_id','tiktok','steam_login','install_id','none'));
-- Разделы внутри категории: «Алмазы», «Монеты DC», «Машины».
ALTER TABLE products ADD COLUMN section TEXT NOT NULL DEFAULT '';

INSERT INTO categories (id, title, title_tj, subtitle, subtitle_tj, description, icon, layout, input_type, input_label, input_hint, delivery, markup_bps, position)
VALUES ('dushanbe-drift', 'Dushanbe Drift', 'Dushanbe Drift', 'Алмазы, монеты, машины', 'Алмос, танга, мошинҳо',
  'Официальный магазин игры Dushanbe Drift. Покупка привязывается к вашей установке игры.', '/catalog/dushanbe-drift/icon.webp', 'packages', 'install_id',
  'ID установки Dushanbe Drift', 'В игре: Профиль → «ID установки». 32 символа, латиница и цифры.', 'manual', 1000, 0);

-- Свои товары: закупки нет, ставим 1 дирам, чтобы работал расчёт прибыли. Цены — стартовые, меняются в админке.
INSERT INTO products (category_id, section, title, title_tj, description, images, units, cost_dirams, price_fixed, active, position) VALUES
 ('dushanbe-drift','Алмазы','100 алмазов','100 алмос','Алмазы для покупки машин, дисков и номеров.','["/catalog/dushanbe-drift/gems-100.webp"]',100,1,1000,true,1),
 ('dushanbe-drift','Алмазы','600 алмазов','600 алмос','Большой набор алмазов — выгоднее на 17%.','["/catalog/dushanbe-drift/gems-600.webp"]',600,1,4900,true,2),
 ('dushanbe-drift','Монеты DC','5 000 монет DC','5 000 тангаи DC','Монеты DC для покупки машин и тюнинга.','["/catalog/dushanbe-drift/dc-5000.webp"]',5000,1,500,true,3),
 ('dushanbe-drift','Монеты DC','20 000 монет DC','20 000 тангаи DC','Большой набор монет DC — выгоднее на 25%.','["/catalog/dushanbe-drift/dc-20000.webp"]',20000,1,1500,true,4),
 ('dushanbe-drift','Машины','Lada 2107 Tuning','Lada 2107 Tuning',E'Классика с тюнингом: заниженная подвеска и спортивные диски.\n\n**Как получить**\nУкажите ID установки игры — машина появится в гараже.','["/catalog/dushanbe-drift/car-lada-2107.webp"]',NULL,1,900,true,10),
 ('dushanbe-drift','Машины','Lada Priora','Lada Priora',E'Лёгкая и быстрая — для первых дрифтов по Душанбе.\n\n**Как получить**\nУкажите ID установки игры — машина появится в гараже.','["/catalog/dushanbe-drift/car-lada-priora.webp"]',NULL,1,900,true,11),
 ('dushanbe-drift','Машины','Mercedes-Benz 190','Mercedes-Benz 190',E'Немецкая классика с задним приводом.\n\n**Как получить**\nУкажите ID установки игры — машина появится в гараже.','["/catalog/dushanbe-drift/car-mercedes-190.webp"]',NULL,1,1200,true,12),
 ('dushanbe-drift','Машины','Mercedes-Benz 190E','Mercedes-Benz 190E',E'Тёмный 190E — стиль 90-х.\n\n**Как получить**\nУкажите ID установки игры — машина появится в гараже.','["/catalog/dushanbe-drift/car-mercedes-190e.webp"]',NULL,1,1500,true,13),
 ('dushanbe-drift','Машины','BMW E34 Stance','BMW E34 Stance',E'E34 в стиле stance: низкая посадка и широкие диски.\n\n**Как получить**\nУкажите ID установки игры — машина появится в гараже.','["/catalog/dushanbe-drift/car-bmw-e34.webp","/catalog/dushanbe-drift/banner.webp"]',NULL,1,2000,true,14),
 ('dushanbe-drift','Машины','BMW M5 Carbon Storm','BMW M5 Carbon Storm',E'Самая мощная машина гаража: карбон и чёрные диски.\n\n**Как получить**\nУкажите ID установки игры — машина появится в гараже.','["/catalog/dushanbe-drift/car-bmw-m5.webp"]',NULL,1,3500,true,15);

INSERT INTO banners (title, subtitle, image, link, season, position) VALUES ('Dushanbe Drift', 'Алмазы, монеты и машины', '/catalog/dushanbe-drift/banner.webp', '#/c/dushanbe-drift', 'all', 0);

-- Отзывы: только по выполненным заказам, один на заказ.
CREATE TABLE reviews (
  id          SERIAL PRIMARY KEY,
  order_id    INTEGER NOT NULL UNIQUE REFERENCES orders(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text        TEXT NOT NULL DEFAULT '' CHECK (length(text) <= 1000),
  title       TEXT NOT NULL,                -- что купили (снимок)
  category_id TEXT,
  kind        TEXT NOT NULL,
  hidden      BOOLEAN NOT NULL DEFAULT false,
  admin_reply TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX reviews_visible ON reviews (created_at DESC) WHERE NOT hidden;
ALTER TABLE orders ADD COLUMN review_skipped BOOLEAN NOT NULL DEFAULT false;

-- Принятие правил: возраст 18+ и версия правил.
ALTER TABLE users ADD COLUMN terms_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN terms_accepted_at TIMESTAMPTZ;
