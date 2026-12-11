-- Способы оплаты: статус (работает / временно не работает / скрыт), комиссия банка и минимум.
ALTER TABLE payment_methods ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','hidden'));
UPDATE payment_methods SET status = CASE WHEN enabled THEN 'active' ELSE 'hidden' END;
ALTER TABLE payment_methods DROP COLUMN enabled;
ALTER TABLE payment_methods ADD COLUMN fee_bps INTEGER NOT NULL DEFAULT 0 CHECK (fee_bps BETWEEN 0 AND 2000);   -- 100 = 1%
ALTER TABLE payment_methods ADD COLUMN min_amount INTEGER NOT NULL DEFAULT 100 CHECK (min_amount BETWEEN 100 AND 10000000);
ALTER TABLE payment_methods ADD COLUMN paused_text TEXT NOT NULL DEFAULT '';
UPDATE payment_methods SET fee_bps = 100, min_amount = 1000 WHERE id = 'dc';

-- Пополнение: amount — сколько придёт на баланс, pay_amount — сколько перевести (с комиссией банка).
ALTER TABLE topups ADD COLUMN fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0);
ALTER TABLE topups ADD COLUMN pay_amount INTEGER;
UPDATE topups SET pay_amount = amount;
ALTER TABLE topups ALTER COLUMN pay_amount SET NOT NULL;
ALTER TABLE topups ADD CONSTRAINT topups_pay_amount CHECK (pay_amount = amount + fee);

-- Пользователи: данные Telegram и блокировка.
ALTER TABLE users ADD COLUMN language_code TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN is_premium BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN block_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN admin_note TEXT NOT NULL DEFAULT '';
CREATE INDEX users_seen ON users (seen_at DESC);
CREATE INDEX users_username ON users (lower(username));

-- Ручная корректировка баланса админом: ключ против дублей.
ALTER TABLE ledger ADD COLUMN request_key UUID;
CREATE UNIQUE INDEX ledger_adjust_key ON ledger (request_key) WHERE request_key IS NOT NULL;

-- Поддержка: один открытый чат на пользователя.
CREATE TABLE support_tickets (
  id          SERIAL PRIMARY KEY,
  user_id     BIGINT NOT NULL REFERENCES users(id),
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  unread_admin INTEGER NOT NULL DEFAULT 0,
  unread_user  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at   TIMESTAMPTZ,
  closed_by   BIGINT
);
CREATE UNIQUE INDEX support_one_open ON support_tickets (user_id) WHERE status = 'open';
CREATE INDEX support_recent ON support_tickets (status, updated_at DESC);

CREATE TABLE support_messages (
  id          BIGSERIAL PRIMARY KEY,
  ticket_id   INTEGER NOT NULL REFERENCES support_tickets(id),
  author      TEXT NOT NULL CHECK (author IN ('user','admin','bot','system')),
  admin_id    BIGINT,
  text        TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 2000),
  request_key UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX support_messages_ticket ON support_messages (ticket_id, id);
CREATE UNIQUE INDEX support_messages_key ON support_messages (ticket_id, request_key) WHERE request_key IS NOT NULL;

-- Картинки, загруженные в админке (баннеры).
CREATE TABLE media (
  id         UUID PRIMARY KEY,
  mime       TEXT NOT NULL,
  content    BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Баннеры на главной, в том числе рекламные.
CREATE TABLE banners (
  id          SERIAL PRIMARY KEY,
  title       TEXT NOT NULL DEFAULT '',
  subtitle    TEXT NOT NULL DEFAULT '',
  image       TEXT NOT NULL,                 -- /banners/x.webp или /media/<uuid>
  link        TEXT NOT NULL DEFAULT '',      -- #/stars или https://…
  season      TEXT NOT NULL DEFAULT 'all' CHECK (season IN ('all','default','winter','spring','summer','autumn')),
  is_ad       BOOLEAN NOT NULL DEFAULT false,
  advertiser  TEXT NOT NULL DEFAULT '',
  starts_at   TIMESTAMPTZ,
  ends_at     TIMESTAMPTZ,
  active      BOOLEAN NOT NULL DEFAULT true,
  position    INTEGER NOT NULL DEFAULT 0,
  views       INTEGER NOT NULL DEFAULT 0,
  clicks      INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO banners (title, subtitle, image, link, season, position) VALUES
  ('Новогодние Stars', 'Подарите звёзды к празднику', '/seasonal/winter/banner-tree.webp', '#/stars', 'winter', 1),
  ('Telegram Stars дешевле', 'Для себя, друзей и коллег', '/banners/stars.webp', '#/stars', 'all', 2),
  ('Premium в подарок', '3, 6 или 12 месяцев', '/banners/gifts.webp', '#/premium', 'all', 3),
  ('Пополнение Steam', 'По логину, в рублях', '/banners/steam.webp', '#/steam', 'all', 4);

-- Ответ админа на вопрос в поддержке прямо в боте (reply на уведомление).
ALTER TABLE admin_messages DROP CONSTRAINT admin_messages_entity_check;
ALTER TABLE admin_messages ADD CONSTRAINT admin_messages_entity_check CHECK (entity IN ('topup','order','ticket'));
