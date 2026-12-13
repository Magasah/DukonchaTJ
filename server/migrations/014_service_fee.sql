-- Танга больше не скидка с цены товара. Они оплачивают только сервисный сбор заказа («батарейка»).
-- Цена товара и наценка всегда оплачиваются деньгами. Старые заказы и балансы танга не меняются:
-- у них fee = 0, а старая скидка остаётся в orders.coins для истории и правильного возврата.
ALTER TABLE orders ADD COLUMN fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0);
ALTER TABLE orders ADD COLUMN fee_coins INTEGER NOT NULL DEFAULT 0;
-- Сбор оплачивается целиком: или деньгами (0), или батарейкой (= fee). Частичной оплаты нет.
ALTER TABLE orders ADD CONSTRAINT orders_fee_coins_check CHECK (fee_coins = 0 OR fee_coins = fee);

-- Старая настройка «скидка танга, % цены» больше не используется.
UPDATE settings SET value = value - 'maxSpendBps' WHERE key = 'coins';
