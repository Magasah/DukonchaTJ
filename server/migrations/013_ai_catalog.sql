-- Каталог как на iOS: разделы (Telegram, Игры, ИИ, Соцсети) и «популярное» на главной. Плюс подписки ИИ-сервисов.

ALTER TABLE categories ADD COLUMN area TEXT NOT NULL DEFAULT 'games' CHECK (area IN ('telegram','games','ai','social','services'));
ALTER TABLE categories ADD COLUMN popular BOOLEAN NOT NULL DEFAULT false;

-- Подписка на аккаунт покупателя по почте (без пароля).
ALTER TABLE categories DROP CONSTRAINT categories_input_type_check;
ALTER TABLE categories ADD CONSTRAINT categories_input_type_check
  CHECK (input_type IN ('tg_username','game_id','tiktok','steam_login','install_id','none','tg_login','tiktok_login','email'));

UPDATE categories SET area = 'telegram' WHERE id IN ('nft', 'tg-premium-login');
UPDATE categories SET area = 'social' WHERE id = 'tiktok';
UPDATE categories SET popular = true WHERE id IN ('dushanbe-drift', 'cpm2', 'tiktok', 'pubg');

INSERT INTO categories (id, title, title_tj, subtitle, subtitle_tj, description, icon, layout, input_type, input_label, input_hint, delivery, markup_bps, position, area, popular) VALUES
  ('chatgpt', 'ChatGPT', 'ChatGPT', 'Подписки Go, Plus, Business, Pro', 'Обунаҳои Go, Plus, Business, Pro',
   'Официальная подписка ChatGPT на ваш аккаунт OpenAI. Пароль не нужен — только почта аккаунта.', '/catalog/ai/icon-chatgpt.webp',
   'listings', 'email', 'Почта аккаунта ChatGPT', 'Подписка оформляется на этот аккаунт. Пароль не нужен.', 'manual', 1500, 10, 'ai', true),
  ('gemini', 'Gemini', 'Gemini', 'Google AI Plus и Pro', 'Google AI Plus ва Pro',
   'Подписки Google Gemini: ссылка-активация или готовый аккаунт. Данные придут прямо в заказе.', '/catalog/ai/icon-gemini.webp',
   'listings', 'none', '', '', 'code', 1500, 11, 'ai', false),
  ('claude', 'Claude', 'Claude', 'Claude Pro и Max', 'Claude Pro ва Max',
   'Подписка Claude приходит подарком на почту вашего аккаунта Anthropic.', '/catalog/ai/icon-claude.webp',
   'listings', 'email', 'Почта аккаунта Claude', 'На эту почту придёт подарок-подписка от claude.ai.', 'manual', 1500, 12, 'ai', false),
  ('capcut', 'CapCut', 'CapCut', 'CapCut Pro', 'CapCut Pro',
   'Готовый личный аккаунт CapCut с активной подпиской Pro. Почта и пароль придут в заказе.', '/catalog/ai/icon-capcut.webp',
   'listings', 'none', '', '', 'code', 1500, 13, 'ai', false),
  ('elevenlabs', 'ElevenLabs', 'ElevenLabs', 'Озвучка и голоса ИИ', 'Овоздиҳӣ ва овозҳои ИИ',
   'Подписка ElevenLabs на ваш аккаунт.', '/catalog/ai/icon-elevenlabs.webp',
   'listings', 'email', 'Почта аккаунта ElevenLabs', 'Подписка оформляется на этот аккаунт.', 'manual', 1500, 14, 'ai', false),
  ('grok', 'Grok', 'Grok', 'SuperGrok', 'SuperGrok',
   'Подписка Grok от xAI на ваш аккаунт.', '/catalog/ai/icon-grok.webp',
   'listings', 'email', 'Почта аккаунта Grok', 'Подписка оформляется на этот аккаунт.', 'manual', 1500, 15, 'ai', false);

-- Закупка в рублях (cost_kop) — по курсу поставщика; продажа — своя цена (price_fixed, дирамы). Сервер не даст продать ниже себестоимости.
INSERT INTO products (category_id, title, title_tj, description, description_tj, images, cost_kop, cost_dirams, cost_estimated, price_fixed, position) VALUES
  ('chatgpt', 'ChatGPT Go · 1 месяц', 'ChatGPT Go · 1 моҳ',
   E'Официальная подписка ChatGPT Go на ваш аккаунт на 1 месяц.\n\n• Больше сообщений и загрузок, чем в бесплатной версии\n• Projects, свои GPT и библиотека\n• Подходит любой аккаунт, даже если подписка уже была\n\nКак получить: укажите почту аккаунта ChatGPT — подписка подключится без входа в аккаунт.\nГарантия — весь срок подписки.',
   E'Обунаи расмии ChatGPT Go ба аккаунти шумо барои 1 моҳ.\n\n• Паёмҳо ва боргузориҳо бештар аз версияи ройгон\n• Projects, GPT-ҳои худ ва китобхона\n\nПочтаи аккаунти ChatGPT-ро нависед — обуна бе ворид шудан пайваст мешавад.\nКафолат — тамоми мӯҳлати обуна.',
   '["/catalog/ai/chatgpt-go.webp"]', 51000, NULL, false, 7500, 1),
  ('chatgpt', 'ChatGPT Plus · 1 месяц', 'ChatGPT Plus · 1 моҳ',
   E'Официальная подписка ChatGPT Plus на ваш аккаунт на 1 месяц.\n\n• Новейшие модели и больше лимитов\n• Codex, Deep research, агенты и Projects\n• Генерация изображений\n• Подходит любой аккаунт, даже если подписка уже была\n\nКак получить: укажите почту аккаунта ChatGPT — подписка подключится без входа в аккаунт.\nГарантия — весь срок подписки.',
   E'Обунаи расмии ChatGPT Plus ба аккаунти шумо барои 1 моҳ.\n\n• Моделҳои навтарин ва лимити бештар\n• Codex, Deep research, агентҳо ва Projects\n• Сохтани тасвирҳо\n\nПочтаи аккаунти ChatGPT-ро нависед — обуна бе ворид шудан пайваст мешавад.\nКафолат — тамоми мӯҳлати обуна.',
   '["/catalog/ai/chatgpt-plus.webp", "/catalog/ai/chatgpt-poster.webp"]', 170000, NULL, false, 23900, 2),
  ('chatgpt', 'ChatGPT Business · 1 месяц', 'ChatGPT Business · 1 моҳ',
   E'Подписка ChatGPT Business (бывший Team) на ваш аккаунт на 1 месяц.\n\n• Рабочее пространство с повышенными лимитами\n• Данные не используются для обучения моделей\n\nКак получить: укажите почту аккаунта ChatGPT.\nГарантия — весь срок подписки.',
   E'Обунаи ChatGPT Business ба аккаунти шумо барои 1 моҳ.\n\n• Фазои корӣ бо лимитҳои баланд\n• Маълумот барои омӯзиши моделҳо истифода намешавад\n\nПочтаи аккаунти ChatGPT-ро нависед.\nКафолат — тамоми мӯҳлати обуна.',
   '["/catalog/ai/chatgpt-business.webp"]', 102000, NULL, false, 14900, 3),
  ('chatgpt', 'ChatGPT Pro (10× лимитов) · 1 месяц', 'ChatGPT Pro (10× лимит) · 1 моҳ',
   E'Официальная подписка ChatGPT Pro на ваш аккаунт на 1 месяц — в 10 раз больше лимитов, чем в Plus.\n\n• Pro-модель, Codex и Deep research\n• Подходит любой аккаунт\n\nКак получить: укажите почту аккаунта ChatGPT.\nГарантия — весь срок подписки.',
   E'Обунаи расмии ChatGPT Pro ба аккаунти шумо барои 1 моҳ — 10 маротиба лимит бештар аз Plus.\n\n• Pro-модел, Codex ва Deep research\n\nПочтаи аккаунти ChatGPT-ро нависед.\nКафолат — тамоми мӯҳлати обуна.',
   '["/catalog/ai/chatgpt-pro100.webp"]', 850000, NULL, false, 114900, 4),
  ('chatgpt', 'ChatGPT Pro (20× лимитов) · 1 месяц', 'ChatGPT Pro (20× лимит) · 1 моҳ',
   E'Официальная подписка ChatGPT Pro на ваш аккаунт на 1 месяц — в 20 раз больше лимитов, чем в Plus.\n\n• Pro-модель, Codex и Deep research\n• Максимальные лимиты для работы и разработки\n\nКак получить: укажите почту аккаунта ChatGPT.\nГарантия — весь срок подписки.',
   E'Обунаи расмии ChatGPT Pro ба аккаунти шумо барои 1 моҳ — 20 маротиба лимит бештар аз Plus.\n\n• Pro-модел, Codex ва Deep research\n\nПочтаи аккаунти ChatGPT-ро нависед.\nКафолат — тамоми мӯҳлати обуна.',
   '["/catalog/ai/chatgpt-pro200.webp"]', 1530000, NULL, false, 204900, 5),

  ('gemini', 'Google AI Plus · 6 месяцев', 'Google AI Plus · 6 моҳ',
   E'Официальная промо-ссылка Google на подписку AI Plus на 6 месяцев.\n\n• Активируется на любой ваш аккаунт Google, карта не нужна\n• Без передачи логина и пароля\n• Активируйте ссылку в течение 24 часов после получения\n\nСсылка придёт в заказе. Гарантия — на активацию.',
   E'Истиноди расмии промо-и Google ба обунаи AI Plus барои 6 моҳ.\n\n• Ба ҳар аккаунти Google-и шумо фаъол мешавад, корт лозим нест\n• Бе додани логин ва парол\n• Истинодро дар давоми 24 соат фаъол кунед\n\nИстинод дар фармоиш меояд. Кафолат — барои фаъолсозӣ.',
   '["/catalog/ai/gemini-plus6.webp"]', 21300, NULL, false, 4200, 1),
  ('gemini', 'Gemini Pro + Antigravity · 3 месяца', 'Gemini Pro + Antigravity · 3 моҳ',
   E'Готовый личный аккаунт Google с активной подпиской Gemini Pro на 3 месяца.\n\n• Все модели Gemini и 5 ТБ облака\n• Можно войти в Antigravity\n• Формат: почта, пароль и резервная почта — придут в заказе\n\nСовет: после входа подождите пару дней, потом меняйте пароль и добавляйте 2FA.\nГарантия — 24 часа на вход в аккаунт.',
   E'Аккаунти тайёри шахсии Google бо обунаи фаъоли Gemini Pro барои 3 моҳ.\n\n• Ҳамаи моделҳои Gemini ва 5 ТБ абр\n• Ба Antigravity ворид шудан мумкин\n• Почта, парол ва почтаи эҳтиётӣ дар фармоиш меоянд\n\nКафолат — 24 соат барои ворид шудан.',
   '["/catalog/ai/gemini-pro3.webp", "/catalog/ai/gemini-poster.webp"]', 51000, NULL, false, 8500, 2),

  ('claude', 'Claude Pro · 1 месяц', 'Claude Pro · 1 моҳ',
   E'Подписка Claude Pro на 1 месяц — подарком на ваш аккаунт.\n\n• Больше сообщений, чем в бесплатной версии\n• Все модели Claude, проекты и память\n• Claude Code, поиск в интернете, работа с файлами\n\nКак получить: укажите почту аккаунта Claude — подарок придёт на неё, примите его на claude.ai. Пароль не нужен.',
   E'Обунаи Claude Pro барои 1 моҳ — ҳамчун тӯҳфа ба аккаунти шумо.\n\n• Паёмҳо бештар аз версияи ройгон\n• Ҳамаи моделҳои Claude, лоиҳаҳо ва хотира\n• Claude Code, ҷустуҷӯ дар интернет, кор бо файлҳо\n\nПочтаи аккаунти Claude-ро нависед — тӯҳфа ба он меояд. Парол лозим нест.',
   '["/catalog/ai/claude-pro.webp"]', NULL, 19600, true, 23900, 1),
  ('claude', 'Claude Max (5×) · 1 месяц', 'Claude Max (5×) · 1 моҳ',
   E'Подписка Claude Max на 1 месяц — в 5 раз больше лимитов, чем в Pro.\n\n• Приоритетный доступ при высокой нагрузке\n• Ранний доступ к новым функциям\n\nКак получить: укажите почту аккаунта Claude — подарок придёт на неё.',
   E'Обунаи Claude Max барои 1 моҳ — 5 маротиба лимит бештар аз Pro.\n\n• Дастрасии афзалиятнок\n• Дастрасии барвақт ба функсияҳои нав\n\nПочтаи аккаунти Claude-ро нависед — тӯҳфа ба он меояд.',
   '["/catalog/ai/claude-max5.webp"]', NULL, 98000, true, 114900, 2),
  ('claude', 'Claude Max (20×) · 1 месяц', 'Claude Max (20×) · 1 моҳ',
   E'Подписка Claude Max на 1 месяц — в 20 раз больше лимитов, чем в Pro.\n\n• Максимум для разработки и больших задач\n• Приоритетный доступ и ранний доступ к новому\n\nКак получить: укажите почту аккаунта Claude — подарок придёт на неё.',
   E'Обунаи Claude Max барои 1 моҳ — 20 маротиба лимит бештар аз Pro.\n\n• Ҳадди аксар барои барномасозӣ ва корҳои калон\n\nПочтаи аккаунти Claude-ро нависед — тӯҳфа ба он меояд.',
   '["/catalog/ai/claude-max20.webp"]', NULL, 196000, true, 204900, 3),

  ('capcut', 'CapCut Pro · 30 дней', 'CapCut Pro · 30 рӯз',
   E'Новый личный аккаунт CapCut с уже активной подпиской Pro на 30 дней.\n\n• Все Pro-эффекты, шаблоны и инструменты\n• Аккаунтом владеете только вы\n• Почта и пароль придут в заказе\n\nГарантия — весь срок подписки.',
   E'Аккаунти нави шахсии CapCut бо обунаи фаъоли Pro барои 30 рӯз.\n\n• Ҳамаи эффектҳо, қолибҳо ва асбобҳои Pro\n• Почта ва парол дар фармоиш меоянд\n\nКафолат — тамоми мӯҳлати обуна.',
   '["/catalog/ai/capcut-30.webp", "/catalog/ai/capcut-poster.webp"]', 21300, NULL, false, 3500, 1),
  ('capcut', 'CapCut Pro · 6 месяцев', 'CapCut Pro · 6 моҳ',
   E'Личный аккаунт CapCut с активной подпиской Pro на 6 месяцев.\n\n• Все Pro-эффекты, шаблоны и инструменты\n• Почта и пароль придут в заказе\n\nГарантия — весь срок подписки.',
   E'Аккаунти шахсии CapCut бо обунаи фаъоли Pro барои 6 моҳ.\n\n• Почта ва парол дар фармоиш меоянд\n\nКафолат — тамоми мӯҳлати обуна.',
   '["/catalog/ai/capcut-6m.webp", "/catalog/ai/capcut-poster.webp"]', 102000, NULL, false, 14900, 2),

  ('elevenlabs', 'ElevenLabs Creator · 3 месяца', 'ElevenLabs Creator · 3 моҳ',
   E'Тариф Creator в ElevenLabs на 3 месяца — озвучка текста, клонирование голоса, дубляж.\n\nКак получить: укажите почту аккаунта ElevenLabs. Если для подключения понадобится что-то ещё, оператор напишет вам в чат.',
   E'Тарифи Creator дар ElevenLabs барои 3 моҳ — овоздиҳии матн, клони овоз, дубляж.\n\nПочтаи аккаунти ElevenLabs-ро нависед.',
   '["/catalog/ai/elevenlabs.webp"]', 76500, NULL, false, 11900, 1),

  ('grok', 'SuperGrok · 1 месяц', 'SuperGrok · 1 моҳ',
   E'Подписка SuperGrok на 1 месяц — расширенные лимиты Grok от xAI.\n\nКак получить: укажите почту аккаунта Grok. Если для подключения понадобится что-то ещё, оператор напишет вам в чат.',
   E'Обунаи SuperGrok барои 1 моҳ — лимитҳои васеи Grok аз xAI.\n\nПочтаи аккаунти Grok-ро нависед.',
   '["/catalog/ai/grok.webp"]', 102000, NULL, false, 14900, 1);
