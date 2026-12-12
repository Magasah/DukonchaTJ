-- К запуску: рассылки, напоминания админу, отметка «бот заблокирован».

ALTER TABLE users ADD COLUMN bot_blocked boolean NOT NULL DEFAULT false;   -- пользователь остановил бота: в рассылку не шлём

CREATE TABLE broadcasts (
  id          serial PRIMARY KEY,
  text        text NOT NULL CHECK (length(text) BETWEEN 1 AND 3500),
  with_button boolean NOT NULL DEFAULT true,
  audience    text NOT NULL CHECK (audience IN ('all', 'ru', 'tj', 'en')),
  status      text NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'done', 'stopped')),
  total       int NOT NULL DEFAULT 0,
  sent        int NOT NULL DEFAULT 0,
  failed      int NOT NULL DEFAULT 0,
  cursor      bigint NOT NULL DEFAULT 0,          -- последний обработанный user id: после перезапуска продолжаем с него
  created_by  bigint NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
-- Одна рассылка за раз: две параллельные — это спам и бан от Telegram.
CREATE UNIQUE INDEX broadcasts_one_running ON broadcasts ((true)) WHERE status = 'sending';

-- Напоминания админу о зависших чеках и заказах (0 → 1 → 2).
ALTER TABLE topups ADD COLUMN reminders int NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN reminders int NOT NULL DEFAULT 0;
