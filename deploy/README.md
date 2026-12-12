# Деплой Дӯконча на VPS с защитой

Схема: **покупатель → Cloudflare → Caddy (HTTPS) → Node.js (127.0.0.1:4173) → PostgreSQL (localhost)**.

Слой за слоем:

| Слой | От чего защищает |
|---|---|
| Cloudflare (бесплатный план) | DDoS любого размера (L3/L4/L7), скрывает настоящий IP сервера, WAF, лимиты на краю сети |
| Файрвол `ufw` (`firewall.sh`) | на 80/443 пускает только Cloudflare: прямую атаку на IP сервера просто не видно; SSH с лимитом |
| Caddy (`Caddyfile`) | HTTPS, таймауты против Slowloris, лимит тела 13 МБ, вебхук только с IP Telegram, скрывает служебные файлы |
| Node.js | лимиты по IP и пользователю, сброс нагрузки (503 «занято» при перегрузке), очередь картинок, кэш, 2FA, журнал |
| systemd (`dukoncha.service`) | песочница (нет записи на диск, нет повышения прав), лимит памяти, автоперезапуск |
| PostgreSQL | слушает только localhost, отдельный пользователь, таймауты запросов 10 с |

## 1. Сервер

Ubuntu 24.04, 1–2 vCPU, 2 ГБ RAM (Hetzner, Timeweb, Aeza — любой).

```bash
sudo apt update && sudo apt install -y postgresql caddy ufw git curl
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash - && sudo apt install -y nodejs
sudo useradd --system --home /opt/dukoncha --shell /usr/sbin/nologin dukoncha
sudo git clone https://github.com/Magasah/DukonchaTJ.git /opt/dukoncha && cd /opt/dukoncha
sudo npm ci && sudo npx vite build && sudo chown -R dukoncha:dukoncha /opt/dukoncha
```

## 2. База

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE dukoncha LOGIN PASSWORD 'длинный-случайный-пароль';
CREATE DATABASE dukoncha OWNER dukoncha;
REVOKE ALL ON DATABASE dukoncha FROM PUBLIC;
SQL
grep -n "^listen_addresses" /etc/postgresql/*/main/postgresql.conf   # должно быть 'localhost' (по умолчанию так и есть)
```

## 3. `.env` (права 600, владелец dukoncha)

```
NODE_ENV=production
DATABASE_URL=postgres://dukoncha:пароль@127.0.0.1:5432/dukoncha
BOT_TOKEN=новый токен из @BotFather
ADMIN_IDS=ваш Telegram ID
PUBLIC_URL=https://shop.example.com
SESSION_SECRET=   # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```
**Не копируйте `.env` с компьютера**: там `DEV_USER_ID` и `NODE_ENV=development`. Сервер сам откажется стартовать с `DEV_USER_ID` на https-адресе, но лучше вообще не переносить этот файл.

```bash
sudo chmod 600 /opt/dukoncha/.env && sudo chown dukoncha:dukoncha /opt/dukoncha/.env
```

## 4. Cloudflare

1. Добавьте домен в Cloudflare и поменяйте NS-серверы у регистратора.
2. DNS: запись `A shop → IP сервера`, **оранжевое облако включено** (Proxied).
3. SSL/TLS → **Full (strict)**; Edge Certificates → Always Use HTTPS, HSTS, минимальный TLS 1.2.
4. Security → WAF → Rate limiting rules (бесплатно 1 правило): `URI Path equals /api/auth` → 30 запросов за 10 с с одного IP → Block на 1 минуту.
5. **Bot Fight Mode не включайте**: он ломает вебхук Telegram и запросы Mini App. Режим «Under Attack» включайте только во время сильной атаки.

## 5. Caddy, файрвол, сервис

```bash
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # замените shop.example.com на свой домен
sudo bash deploy/firewall.sh                     # ufw + список адресов Cloudflare для Caddy
sudo cp deploy/dukoncha.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now dukoncha && sudo systemctl reload caddy
journalctl -u dukoncha -f                        # логи
```

## 6. После запуска

- Откройте бота → /start; в админке включите 2FA (без неё админка закрыта).
- Сделайте бота админом канала @DukonchaTJ.
- Проверьте курс: Админка → Цены → курс (живой ответ Alif).
- **Резервные копии** каждую ночь, храните 14 дней и копируйте вне сервера:
  ```bash
  echo '30 3 * * * postgres pg_dump -Fc dukoncha > /var/backups/dukoncha-$(date +\%F).dump && find /var/backups -name "dukoncha-*.dump" -mtime +14 -delete' | sudo tee /etc/cron.d/dukoncha-backup
  ```
- Обновление: `cd /opt/dukoncha && sudo -u dukoncha git pull && sudo npm ci && sudo npx vite build && sudo systemctl restart dukoncha`.
