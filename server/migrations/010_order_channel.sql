ALTER TABLE orders ADD COLUMN channel TEXT NOT NULL DEFAULT 'telegram' CHECK(channel IN ('telegram','web'));
