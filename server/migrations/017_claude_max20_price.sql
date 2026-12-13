-- Claude Max 20×: закупка примерная, при 2049 TJS прибыль была ~4%. Поднимаем до 2199 TJS (~10%).
UPDATE products SET price_fixed = 219900, updated_at = now() WHERE category_id = 'claude' AND title = 'Claude Max (20×) · 1 месяц' AND price_fixed = 204900;
