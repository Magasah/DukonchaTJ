-- Безопасность: повторные чеки, отзыв сессий, 2FA админа, журнал действий админа.

-- Отпечатки чека: точный (sha256 исходного файла) и похожий (dHash 1024 бита).
ALTER TABLE topups
  ADD COLUMN receipt_sha256   bytea,
  ADD COLUMN receipt_phash    bit(1024),
  ADD COLUMN receipt_similar  uuid REFERENCES topups(id),
  ADD COLUMN receipt_distance int;

-- Один и тот же файл чека не может висеть на двух живых заявках (защита и от гонки двух загрузок).
CREATE UNIQUE INDEX topups_receipt_once ON topups (receipt_sha256)
  WHERE receipt_sha256 IS NOT NULL AND status IN ('pending', 'approved');
CREATE INDEX topups_receipt_recent ON topups (submitted_at DESC) WHERE receipt_phash IS NOT NULL;

-- Версия сессий: подняли — все старые токены пользователя перестают работать.
ALTER TABLE users ADD COLUMN session_version int NOT NULL DEFAULT 0;

-- 2FA (TOTP) для админов. Секрет хранится зашифрованным (AES-256-GCM, ключ из SESSION_SECRET).
CREATE TABLE admin_2fa (
  user_id     bigint PRIMARY KEY,
  secret      bytea NOT NULL,
  enabled     boolean NOT NULL DEFAULT false,
  last_step   bigint NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  enabled_at  timestamptz
);

-- Журнал действий админа: только добавление.
CREATE TABLE admin_log (
  id         bigserial PRIMARY KEY,
  admin_id   bigint NOT NULL,
  source     text NOT NULL CHECK (source IN ('web', 'bot')),
  action     text NOT NULL,
  target     text NOT NULL DEFAULT '',
  details    jsonb NOT NULL DEFAULT '{}',
  ip         text NOT NULL DEFAULT '',
  status     int,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX admin_log_recent ON admin_log (created_at DESC);
CREATE FUNCTION append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER admin_log_append_only BEFORE UPDATE OR DELETE ON admin_log
  FOR EACH ROW EXECUTE FUNCTION append_only();
