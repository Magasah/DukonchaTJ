# Деплой на Railway (через GitHub, без своего домена)

Railway сам собирает проект из GitHub, даёт HTTPS-адрес вида `dukoncha-production.up.railway.app` и базу PostgreSQL.
Каждый `git push` в `main` — автоматический деплой. Свой сервер, Caddy, файрвол не нужны.

Код уже подготовлен: на Railway сервер сам слушает правильный адрес, берёт IP покупателя из `X-Real-IP`
(его прокси Railway всегда перезаписывает), домен берёт из `RAILWAY_PUBLIC_DOMAIN`, на https включает строгий режим.

## Шаг 1. Аккаунт
1. Откройте **railway.com** → **Login** → **Continue with GitHub** (аккаунт Magasah).
2. Оформите план **Hobby** (5 $ в месяц, в них входит 5 $ ресурсов; маленькому магазину обычно хватает). Нужна карта Visa/Mastercard.

## Шаг 2. Проект из GitHub
1. **New Project** → **Deploy from GitHub repo** → выдайте Railway доступ к репозиторию **Magasah/DukonchaTJ** → выберите его.
2. Railway начнёт первую сборку. Она упадёт — это нормально: ещё нет базы и переменных.

## Шаг 3. База PostgreSQL
1. В проекте: **+ Create** (или **New**) → **Database** → **PostgreSQL**.
2. Подождите, пока база станет зелёной.

## Шаг 4. Переменные
Сервис **DukonchaTJ** → вкладка **Variables** → **New Variable**, по одной:

| Переменная | Значение |
|---|---|
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` — ссылка на базу из шага 3 (Railway подставит адрес сам) |
| `BOT_TOKEN` | **новый** токен из @BotFather (старый перевыпустите: /revoke) |
| `ADMIN_IDS` | ваш Telegram ID (узнать: @userinfobot) |
| `SESSION_SECRET` | 64 случайных символа: на компьютере `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |

**Не добавляйте** `NODE_ENV`, `DEV_USER_ID`, `PORT`, `HOST` — определяются сами. `PUBLIC_URL` можно не задавать (берётся из домена Railway), но надёжнее вписать явно: `https://ваш-адрес.up.railway.app`. С `DEV_USER_ID` сервер специально не запустится.
`SESSION_SECRET` не меняйте после запуска: им зашифрованы ключи 2FA и данные входа покупателей.

## Шаг 5. Домен
Сервис → **Settings** → **Networking** → **Generate Domain**. Появится адрес `…up.railway.app` — это адрес Mini App.

## Шаг 6. Сборка и запуск
Сервис → **Settings**:
- **Build** → Custom Build Command: **оставьте пустым** (Railway сам выполнит `npm run build`) или впишите `npm run build`. Не добавляйте `npm ci` — Railway уже ставит пакеты сам.
- **Deploy** → Custom Start Command: `node server/index.ts`
- **Deploy** → Healthcheck Path: `/healthz`
- **Restart Policy**: On Failure

Нажмите **Deploy** (или Redeploy).

## Шаг 7. Проверка
1. **Deployments** → **View Logs**. Должно быть:
   - `migration applied: 001_init.sql` … `009_login_products.sql`
   - `Дӯконча API · http://:::8080 · production`
   - `bot: webhook https://…up.railway.app/tg/webhook`
2. Откройте `https://ваш-адрес.up.railway.app/healthz` → `{"ok":true}`.
3. Напишите боту /start → выбор языка.

## Шаг 8. BotFather и дальше
Дальше — `LAUNCH.md` с раздела 3 (BotFather → Mini App URL = ваш адрес Railway, аватар, канал, админка, пробная покупка).

## Обновления
`git push` в `main` → Railway сам пересоберёт и перезапустит. Миграции базы применяются при старте автоматически.
Если сборка упала — смотрите **Build Logs**; старая версия продолжает работать, пока новая не пройдёт проверку `/healthz`.

## Резервные копии
Откройте базу Postgres в проекте и проверьте вкладку **Backups**, если она доступна на вашем плане.
Дополнительно раз в неделю: **Postgres → Connect** → скопируйте публичный URL и на компьютере выполните
`pg_dump -Fc "URL" > dukoncha-ДАТА.dump`.

## Cloudflare
Чтобы поставить Cloudflare перед сервером (защита от DDoS, скрытие адреса), нужен **свой домен**.
Без домена Cloudflare может работать только как Worker-посредник на `*.workers.dev`, но на бесплатном плане у Worker лимит запросов в сутки,
а прямой адрес Railway всё равно останется открытым. Поэтому:
1. **Сейчас** запускаемся на адресе Railway. Защита приложения (лимиты, сброс нагрузки, 2FA, CSP, фаззинг) работает и так.
2. **Когда магазин пойдёт** — купите домен (обычно 1–12 $ в год), добавьте его в Cloudflare (бесплатно), включите прокси и подключите домен к Railway
   (Settings → Networking → Custom Domain). Инструкцию дам отдельно.
