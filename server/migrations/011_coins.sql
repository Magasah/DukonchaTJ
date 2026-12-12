-- Танга — бонусная монета магазина. 1 танга = 1 дирам скидки (100 танга = 1 TJS).
-- Танга нельзя купить за деньги, вывести или перевести другому человеку. Только заработать и потратить в Дӯконча.
-- Баланс танга = сумма строк coin_ledger. Таблица только на добавление, как ledger для денег.

CREATE TABLE coin_ledger (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id),
  amount     INTEGER NOT NULL CHECK (amount <> 0),
  kind       TEXT NOT NULL CHECK (kind IN (
               'cashback',     -- кешбэк с выполненного заказа (ref = id заказа)
               'spend',        -- списание как скидка в заказе (ref = id заказа)
               'refund',       -- возврат списанных танга при отмене заказа (ref = id заказа)
               'checkin',      -- ежедневный вход (ref = дата по Душанбе)
               'referral',     -- пригласивший: друг сделал первый заказ (ref = id друга)
               'invite_bonus', -- приглашённый: бонус за первый заказ (ref = свой id)
               'task',         -- задание: подписка на канал (ref = id задания)
               'review',       -- отзыв о выполненном заказе (ref = id заказа)
               'ticket',       -- билеты розыгрыша за танга (ref = id розыгрыша:ключ запроса)
               'prize',        -- приз розыгрыша в танга (ref = id розыгрыша)
               'admin',        -- ручная корректировка (ref = ключ запроса)
               'expire'        -- сгорание после долгой неактивности (ref = дата)
             )),
  ref        TEXT NOT NULL,
  note       TEXT NOT NULL DEFAULT '',
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((kind IN ('cashback','refund','checkin','referral','invite_bonus','task','review','prize') AND amount > 0)
      OR (kind IN ('spend','ticket','expire') AND amount < 0)
      OR kind = 'admin')
);
-- Каждое начисление и списание — ровно один раз: один кешбэк на заказ, один вход в день, одна награда за друга и т.д.
CREATE UNIQUE INDEX coin_ledger_once ON coin_ledger (user_id, kind, ref);
CREATE INDEX coin_ledger_user ON coin_ledger (user_id, id DESC);
CREATE TRIGGER coin_ledger_no_update BEFORE UPDATE OR DELETE ON coin_ledger FOR EACH ROW EXECUTE FUNCTION ledger_immutable();

CREATE FUNCTION coin_ledger_no_negative() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.amount < 0 AND (SELECT COALESCE(SUM(amount), 0) FROM coin_ledger WHERE user_id = NEW.user_id) < 0 THEN
    RAISE EXCEPTION 'insufficient coins' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER coin_ledger_balance_check AFTER INSERT ON coin_ledger FOR EACH ROW EXECUTE FUNCTION coin_ledger_no_negative();

-- Заказ: сколько танга списано скидкой. Деньгами списано price - coins.
ALTER TABLE orders ADD COLUMN coins INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0);
ALTER TABLE orders ADD CONSTRAINT orders_coins_lt_price CHECK (coins < price);

-- Приглашения и ежедневный вход.
ALTER TABLE users
  ADD COLUMN referred_by    BIGINT REFERENCES users(id),
  ADD COLUMN referred_at    TIMESTAMPTZ,
  ADD COLUMN checkin_day    DATE,
  ADD COLUMN checkin_streak INTEGER NOT NULL DEFAULT 0;
CREATE INDEX users_referred_by ON users (referred_by) WHERE referred_by IS NOT NULL;

-- Задания за танга: подписка на канал (наш или спонсора — спонсор платит магазину за подписчиков).
CREATE TABLE coin_tasks (
  id         SERIAL PRIMARY KEY,
  channel    TEXT NOT NULL CHECK (channel ~ '^[A-Za-z][A-Za-z0-9_]{3,31}$'),
  title      TEXT NOT NULL,
  title_tj   TEXT NOT NULL DEFAULT '',
  title_en   TEXT NOT NULL DEFAULT '',
  reward     INTEGER NOT NULL CHECK (reward BETWEEN 1 AND 100000),
  sponsor    TEXT NOT NULL DEFAULT '',
  active     BOOLEAN NOT NULL DEFAULT true,
  position   INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO coin_tasks (channel, title, title_tj, title_en, reward, position)
VALUES ('DukonchaTJ', 'Подписаться на канал Дӯконча', 'Обуна ба канали Дӯконча', 'Subscribe to the Dukoncha channel', 50, 1);

-- Розыгрыши. Победители выбираются честно: до старта публикуется sha256(seed), после розыгрыша — сам seed.
CREATE TABLE giveaways (
  id             SERIAL PRIMARY KEY,
  title          TEXT NOT NULL,
  title_tj       TEXT NOT NULL DEFAULT '',
  title_en       TEXT NOT NULL DEFAULT '',
  prize          TEXT NOT NULL,
  prize_tj       TEXT NOT NULL DEFAULT '',
  prize_en       TEXT NOT NULL DEFAULT '',
  image          TEXT NOT NULL DEFAULT '',
  sponsor        TEXT NOT NULL DEFAULT '',
  ends_at        TIMESTAMPTZ NOT NULL,
  winners_count  INTEGER NOT NULL DEFAULT 1 CHECK (winners_count BETWEEN 1 AND 100),
  free_ticket    BOOLEAN NOT NULL DEFAULT true,
  ticket_price   INTEGER NOT NULL DEFAULT 100 CHECK (ticket_price >= 0),
  max_tickets    INTEGER NOT NULL DEFAULT 10 CHECK (max_tickets BETWEEN 1 AND 1000),
  prize_coins    INTEGER NOT NULL DEFAULT 0 CHECK (prize_coins >= 0),   -- приз танга начисляется автоматически
  seed           TEXT NOT NULL,                  -- секрет до розыгрыша, наружу не отдаётся
  seed_hash      TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','drawn','cancelled')),
  winners        JSONB NOT NULL DEFAULT '[]',
  drawn_at       TIMESTAMPTZ,
  created_by     BIGINT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE giveaway_tickets (
  id          BIGSERIAL PRIMARY KEY,
  giveaway_id INTEGER NOT NULL REFERENCES giveaways(id),
  user_id     BIGINT NOT NULL REFERENCES users(id),
  count       INTEGER NOT NULL CHECK (count BETWEEN 1 AND 1000),
  free        BOOLEAN NOT NULL,
  request_key UUID NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (giveaway_id, user_id, request_key)
);
CREATE UNIQUE INDEX giveaway_one_free ON giveaway_tickets (giveaway_id, user_id) WHERE free;
CREATE INDEX giveaway_tickets_by ON giveaway_tickets (giveaway_id, id);

INSERT INTO banners (title, subtitle, image, link, season, position)
VALUES ('Танга — бонусные монеты', 'Кешбэк 2% и награда за каждый день', '/brand/tanga/banner-coin-launch.webp', '#/coins', 'all', 0);
