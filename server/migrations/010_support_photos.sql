-- Фото в чате поддержки из приложения. Хранится уже очищенным (пересжатый WebP без метаданных), видят только автор чата и админ после 2FA.
ALTER TABLE support_messages ADD COLUMN photo bytea;
ALTER TABLE support_messages ADD CONSTRAINT support_photo_size CHECK (photo IS NULL OR octet_length(photo) <= 3000000);
