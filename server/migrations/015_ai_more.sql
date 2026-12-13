-- Остальные позиции поставщика ChatGPT: эконом-Plus, Plus без гарантии, пакеты кредитов.
-- И остатки по поставщику: товар, которого нет у поставщика, не продаётся (остаток 0 — карточка скрыта до пополнения в админке).
INSERT INTO products (category_id, title, title_tj, description, description_tj, images, cost_kop, cost_estimated, price_fixed, position, stock) VALUES
  ('chatgpt', 'ChatGPT Plus · готовый аккаунт · 1 месяц', 'ChatGPT Plus · аккаунти тайёр · 1 моҳ',
   E'Готовый аккаунт ChatGPT с активной подпиской Plus на 1 месяц.\n\n• Почта и пароль аккаунта придут в заказе\n• Укажите свою почту — по ней оператор свяжется, если что-то понадобится\n\nГарантия — весь срок подписки.',
   E'Аккаунти тайёри ChatGPT бо обунаи фаъоли Plus барои 1 моҳ.\n\n• Почта ва пароли аккаунт дар фармоиш меоянд\n• Почтаи худро нависед — барои тамос\n\nКафолат — тамоми мӯҳлати обуна.',
   '["/catalog/ai/chatgpt-plus-acc.webp"]', 102000, false, 16200, 6, 0),
  ('chatgpt', 'ChatGPT Plus · 1 месяц · без гарантии', 'ChatGPT Plus · 1 моҳ · бе кафолат',
   E'Подписка ChatGPT Plus на 1 месяц по сниженной цене.\n\n⚠️ Без гарантии: если подписка слетит раньше срока, замены и возврата не будет. Нужна гарантия — берите обычный ChatGPT Plus.\n\nУкажите почту аккаунта ChatGPT.',
   E'Обунаи ChatGPT Plus барои 1 моҳ бо нархи арзон.\n\n⚠️ Бе кафолат: агар обуна пеш аз мӯҳлат қатъ шавад, иваз ва баргардонидан нест. Кафолат лозим бошад — ChatGPT Plus-и оддиро гиред.\n\nПочтаи аккаунти ChatGPT-ро нависед.',
   '["/catalog/ai/chatgpt-plus-lite.webp"]', 55300, false, 8900, 7, 0),
  ('chatgpt', 'ChatGPT · 250 кредитов', 'ChatGPT · 250 кредит',
   E'Дополнительные кредиты для вашего аккаунта ChatGPT — сверх лимитов подписки (Codex, агенты, генерации).\n\nУкажите почту аккаунта ChatGPT, кредиты зачисляются на него.',
   E'Кредитҳои иловагӣ барои аккаунти ChatGPT-и шумо — аз болои лимитҳои обуна (Codex, агентҳо, тасвирҳо).\n\nПочтаи аккаунти ChatGPT-ро нависед.',
   '["/catalog/ai/chatgpt-cr250.webp"]', 119000, false, 16900, 8, 2),
  ('chatgpt', 'ChatGPT · 500 кредитов', 'ChatGPT · 500 кредит',
   E'Дополнительные кредиты для вашего аккаунта ChatGPT — сверх лимитов подписки (Codex, агенты, генерации).\n\nУкажите почту аккаунта ChatGPT, кредиты зачисляются на него.',
   E'Кредитҳои иловагӣ барои аккаунти ChatGPT-и шумо — аз болои лимитҳои обуна.\n\nПочтаи аккаунти ChatGPT-ро нависед.',
   '["/catalog/ai/chatgpt-cr500.webp"]', 221000, false, 30900, 9, 0),
  ('chatgpt', 'ChatGPT · 1 000 кредитов', 'ChatGPT · 1 000 кредит',
   E'Дополнительные кредиты для вашего аккаунта ChatGPT — сверх лимитов подписки (Codex, агенты, генерации).\n\nУкажите почту аккаунта ChatGPT, кредиты зачисляются на него.',
   E'Кредитҳои иловагӣ барои аккаунти ChatGPT-и шумо — аз болои лимитҳои обуна.\n\nПочтаи аккаунти ChatGPT-ро нависед.',
   '["/catalog/ai/chatgpt-cr1000.webp"]', 425000, false, 57900, 10, 1),
  ('chatgpt', 'ChatGPT · 2 000 кредитов', 'ChatGPT · 2 000 кредит',
   E'Дополнительные кредиты для вашего аккаунта ChatGPT — сверх лимитов подписки (Codex, агенты, генерации).\n\nУкажите почту аккаунта ChatGPT, кредиты зачисляются на него.',
   E'Кредитҳои иловагӣ барои аккаунти ChatGPT-и шумо — аз болои лимитҳои обуна.\n\nПочтаи аккаунти ChatGPT-ро нависед.',
   '["/catalog/ai/chatgpt-cr2000.webp"]', 782000, false, 104900, 11, 2),
  ('chatgpt', 'ChatGPT · 2 500 кредитов', 'ChatGPT · 2 500 кредит',
   E'Дополнительные кредиты для вашего аккаунта ChatGPT — сверх лимитов подписки (Codex, агенты, генерации).\n\nУкажите почту аккаунта ChatGPT, кредиты зачисляются на него.',
   E'Кредитҳои иловагӣ барои аккаунти ChatGPT-и шумо — аз болои лимитҳои обуна.\n\nПочтаи аккаунти ChatGPT-ро нависед.',
   '["/catalog/ai/chatgpt-cr2500.webp"]', 1020000, false, 136900, 12, 4);

-- Остатки по поставщику (13.12.2026). Claude — свой поставщик, без ограничения.
UPDATE products SET stock = CASE title
    WHEN 'Google AI Plus · 6 месяцев' THEN 0
    WHEN 'Gemini Pro + Antigravity · 3 месяца' THEN 6
    WHEN 'ChatGPT Go · 1 месяц' THEN 31
    WHEN 'ChatGPT Plus · 1 месяц' THEN 42
    WHEN 'ChatGPT Business · 1 месяц' THEN 0
    WHEN 'ChatGPT Pro (10× лимитов) · 1 месяц' THEN 10
    WHEN 'ChatGPT Pro (20× лимитов) · 1 месяц' THEN 11
    WHEN 'CapCut Pro · 30 дней' THEN 0
    WHEN 'CapCut Pro · 6 месяцев' THEN 1
    WHEN 'ElevenLabs Creator · 3 месяца' THEN 0
    WHEN 'SuperGrok · 1 месяц' THEN 2
  END
WHERE category_id IN ('chatgpt', 'gemini', 'capcut', 'elevenlabs', 'grok') AND stock IS NULL AND title IN (
  'Google AI Plus · 6 месяцев', 'Gemini Pro + Antigravity · 3 месяца', 'ChatGPT Go · 1 месяц', 'ChatGPT Plus · 1 месяц', 'ChatGPT Business · 1 месяц',
  'ChatGPT Pro (10× лимитов) · 1 месяц', 'ChatGPT Pro (20× лимитов) · 1 месяц', 'CapCut Pro · 30 дней', 'CapCut Pro · 6 месяцев',
  'ElevenLabs Creator · 3 месяца', 'SuperGrok · 1 месяц');
