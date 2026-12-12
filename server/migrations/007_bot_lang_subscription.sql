-- Язык выбирается в боте (TJ / RU / EN) и общий для бота и Mini App. Обязательная подписка на канал.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_lang_check;
ALTER TABLE users ADD CONSTRAINT users_lang_check CHECK (lang IN ('ru', 'tj', 'en'));
ALTER TABLE users
  ADD COLUMN lang_chosen     boolean NOT NULL DEFAULT false,   -- выбрал язык сам (в боте или в профиле)
  ADD COLUMN channel_member  boolean,                          -- последний результат проверки подписки
  ADD COLUMN channel_checked timestamptz;

-- file_id загруженных в Telegram файлов (приветственная анимация), чтобы не загружать их заново.
CREATE TABLE bot_files (
  key        text PRIMARY KEY,
  file_id    text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
