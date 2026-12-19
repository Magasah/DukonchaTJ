-- Автовыдача Stars/Premium через Fragment. Одна строка на заказ (PRIMARY KEY) — второй платёж по заказу невозможен.
-- Статусы:
--   quoting   — спрашиваем цену у Fragment (денег не двигали)
--   quoted    — цена есть, ждём «⚡ Оплатить» (полуавто) или платим сами (авто)
--   paying    — проверяем лимиты и баланс, подписываем (в сеть ещё не ушло)
--   sent      — подписанный перевод сохранён и отправлен; ждём его в блокчейне
--   confirmed — перевод в блокчейне, заказ выполнен
--   failed    — точно не оплачено (ошибка до отправки или перевод истёк, не исполнившись) — можно повторить
--   manual    — передано админу вручную (минус, нет получателя, вход Fragment устарел…)
--   unknown   — непонятно, ушли ли деньги: только ручная проверка, автоматически больше не платим
CREATE TABLE fragment_jobs (
  order_id        INTEGER PRIMARY KEY REFERENCES orders(id),
  kind            TEXT NOT NULL CHECK (kind IN ('stars', 'premium')),
  status          TEXT NOT NULL CHECK (status IN ('quoting','quoted','paying','sent','confirmed','failed','manual','unknown')),
  req_id          TEXT,
  recipient_name  TEXT NOT NULL DEFAULT '',
  dest            TEXT,
  ton_nano        BIGINT CHECK (ton_nano IS NULL OR ton_nano > 0),
  cost_dirams     INTEGER,
  profit_dirams   INTEGER,
  payload         TEXT,
  quote_until     TIMESTAMPTZ,
  quoted_at       TIMESTAMPTZ,
  seqno           INTEGER,
  boc             TEXT,
  msg_expires_at  TIMESTAMPTZ,
  sent_at         TIMESTAMPTZ,
  tx_hash         TEXT,
  error           TEXT NOT NULL DEFAULT '',
  paid_by         BIGINT,
  attempts        INTEGER NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- отправленный перевод всегда сохранён до отправки
  CHECK (status NOT IN ('sent', 'confirmed') OR (boc IS NOT NULL AND seqno IS NOT NULL AND ton_nano IS NOT NULL))
);
CREATE INDEX fragment_jobs_open ON fragment_jobs (updated_at) WHERE status IN ('quoting', 'paying', 'sent');
CREATE INDEX fragment_jobs_spent ON fragment_jobs (sent_at) WHERE status IN ('sent', 'confirmed', 'unknown');
