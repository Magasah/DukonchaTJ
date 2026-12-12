#!/usr/bin/env bash
# Файрвол VPS: снаружи открыт только SSH и 80/443 — и 80/443 только для Cloudflare (настоящий IP сервера скрыт).
# Запуск: sudo bash deploy/firewall.sh   (повторять раз в месяц: Cloudflare иногда добавляет адреса)
set -euo pipefail
v4=$(curl -fsS https://www.cloudflare.com/ips-v4)
v6=$(curl -fsS https://www.cloudflare.com/ips-v6)

ufw --force reset
ufw default deny incoming
ufw default allow outgoing
ufw limit 22/tcp comment 'SSH (перебор паролей ограничен)'
for ip in $v4 $v6; do
  ufw allow proto tcp from "$ip" to any port 80,443 comment 'Cloudflare'
done
ufw --force enable

# Caddy доверяет заголовку CF-Connecting-IP только от Cloudflare.
echo "trusted_proxies static $(echo $v4 $v6 | tr '\n' ' ')" > /etc/caddy/cloudflare.caddy
systemctl reload caddy || true
echo "Готово: 80/443 только Cloudflare, SSH с лимитом. PostgreSQL слушает только localhost (проверьте listen_addresses)."
