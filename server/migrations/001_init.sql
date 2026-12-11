-- Деньги храним в дирамах (1 TJS = 100 дирам) целыми числами. Никаких float.

CREATE TABLE users (
  id          BIGINT PRIMARY KEY,               -- Telegram user id
  username    TEXT NOT NULL DEFAULT '',
  first_name  TEXT NOT NULL DEFAULT '',
  last_name   TEXT NOT NULL DEFAULT '',
  photo_url   TEXT NOT NULL DEFAULT '',
  lang        TEXT NOT NULL DEFAULT 'ru' CHECK (lang IN ('ru','tj')),
  blocked     BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  seen_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE payment_methods (
  id         TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9_-]{2,32}$'),
  name       TEXT NOT NULL,
  logo       TEXT NOT NULL DEFAULT '',          -- путь к картинке в /cards
  details    TEXT NOT NULL,                     -- номер телефона/карты
  recipient  TEXT NOT NULL DEFAULT '',          -- имя получателя
  app_link   TEXT NOT NULL DEFAULT '',          -- ссылка, открывающая приложение банка ({amount} подставится)
  note       TEXT NOT NULL DEFAULT '',
  enabled    BOOLEAN NOT NULL DEFAULT true,
  position   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE topups (
  id            UUID PRIMARY KEY,
  user_id       BIGINT NOT NULL REFERENCES users(id),
  amount        INTEGER NOT NULL CHECK (amount BETWEEN 100 AND 100000000),
  method_id     TEXT NOT NULL REFERENCES payment_methods(id),
  method_name   TEXT NOT NULL,                  -- снимок реквизитов на момент заявки
  details       TEXT NOT NULL,
  recipient     TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('draft','pending','approved','rejected','expired')),
  receipt       BYTEA,
  reason        TEXT NOT NULL DEFAULT '',
  request_key   UUID NOT NULL,
  reviewed_by   BIGINT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  submitted_at  TIMESTAMPTZ,
  reviewed_at   TIMESTAMPTZ,
  UNIQUE (user_id, request_key),
  CHECK (status NOT IN ('pending','approved') OR receipt IS NOT NULL)
);
CREATE INDEX topups_user ON topups (user_id, created_at DESC);
CREATE INDEX topups_pending ON topups (submitted_at) WHERE status = 'pending';
-- У пользователя не больше одной незавершённой заявки (черновик или на проверке).
CREATE UNIQUE INDEX topups_one_open ON topups (user_id) WHERE status IN ('draft','pending');

CREATE TABLE orders (
  id              SERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id),
  kind            TEXT NOT NULL CHECK (kind IN ('stars','premium','steam')),
  units           INTEGER NOT NULL CHECK (units > 0),   -- звёзды / месяцы / рубли Steam
  recipient       TEXT NOT NULL,
  title           TEXT NOT NULL,
  price           INTEGER NOT NULL CHECK (price > 0),   -- что заплатил покупатель, дирамы
  cost            INTEGER NOT NULL CHECK (cost > 0),    -- себестоимость закупки, дирамы
  bank_fee        INTEGER NOT NULL DEFAULT 0,
  profit          INTEGER NOT NULL,
  pricing_version INTEGER NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('paid','processing','done','cancelled')),
  cancel_reason   TEXT NOT NULL DEFAULT '',
  request_key     UUID NOT NULL,
  handled_by      BIGINT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, request_key),
  CHECK (profit >= 0)
);
CREATE INDEX orders_user ON orders (user_id, id DESC);
CREATE INDEX orders_open ON orders (id) WHERE status IN ('paid','processing');

-- Журнал движения денег. Баланс = сумма строк. Строки нельзя менять и удалять.
CREATE TABLE ledger (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id),
  amount     INTEGER NOT NULL CHECK (amount <> 0),
  kind       TEXT NOT NULL CHECK (kind IN ('topup','order','refund','adjust')),
  topup_id   UUID REFERENCES topups(id),
  order_id   INTEGER REFERENCES orders(id),
  note       TEXT NOT NULL DEFAULT '',
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (
    (kind = 'topup'  AND topup_id IS NOT NULL AND order_id IS NULL AND amount > 0) OR
    (kind = 'order'  AND order_id IS NOT NULL AND topup_id IS NULL AND amount < 0) OR
    (kind = 'refund' AND order_id IS NOT NULL AND topup_id IS NULL AND amount > 0) OR
    (kind = 'adjust' AND topup_id IS NULL AND order_id IS NULL)
  )
);
CREATE INDEX ledger_user ON ledger (user_id, id DESC);
CREATE UNIQUE INDEX ledger_one_credit_per_topup ON ledger (topup_id) WHERE kind = 'topup';
CREATE UNIQUE INDEX ledger_one_debit_per_order ON ledger (order_id) WHERE kind = 'order';
CREATE UNIQUE INDEX ledger_one_refund_per_order ON ledger (order_id) WHERE kind = 'refund';

CREATE FUNCTION ledger_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'ledger is append-only'; END $$;
CREATE TRIGGER ledger_no_update BEFORE UPDATE OR DELETE ON ledger FOR EACH ROW EXECUTE FUNCTION ledger_immutable();

-- Баланс не может уйти в минус: проверка после каждой вставки (внутри той же транзакции).
CREATE FUNCTION ledger_no_negative() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT COALESCE(SUM(amount), 0) FROM ledger WHERE user_id = NEW.user_id) < 0 THEN
    RAISE EXCEPTION 'insufficient balance' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ledger_balance_check AFTER INSERT ON ledger FOR EACH ROW EXECUTE FUNCTION ledger_no_negative();

INSERT INTO payment_methods (id, name, logo, details, recipient, app_link, enabled, position) VALUES
  ('alif', 'Alif Mobi', '/cards/alif.svg', '+992 000 00 00 00', '', 'https://app.adjust.com/18b07et6?adgroup=alifmobi&creative=120stran', false, 1),
  ('dc',   'DC City',   '/cards/dc_city.svg', '+992 000 00 00 00', '', '', false, 2),
  ('card', 'Банковская карта', '/cards/mastercard.svg', '0000 0000 0000 0000', '', '', false, 3);

-- Сообщения бота у админов, чтобы после решения обновить их у всех.
CREATE TABLE admin_messages (
  entity     TEXT NOT NULL CHECK (entity IN ('topup','order')),
  entity_id  TEXT NOT NULL,
  chat_id    BIGINT NOT NULL,
  message_id INTEGER NOT NULL,
  is_photo   BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY (entity, entity_id, chat_id)
);
