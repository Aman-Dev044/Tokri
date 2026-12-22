#!/usr/bin/env bash
# ════════════════════════════════════════════════════════════════════════
#  Put SmartMartKart behind HTTPS on an Ubuntu/Debian server (nginx + Let's Encrypt)
# ════════════════════════════════════════════════════════════════════════
#
#  Usage (as a sudo-capable user, from the repo root on the server):
#
#    sudo bash deploy/setup-https.sh <web-domain> <api-domain> <email>
#    e.g. sudo bash deploy/setup-https.sh smartmartkart.example.in api.smartmartkart.example.in ops@example.in
#
#  Before running: point BOTH domains' DNS A records at this server's IP
#  and open ports 80 and 443 in the firewall / cloud security group.
#
#  What it does:
#    1. installs nginx and certbot
#    2. issues a certificate for each domain (HTTP-01 challenge)
#    3. installs the SmartMartKart site (deploy/nginx/smartmartkart.conf.template)
#    4. reloads nginx; certbot's timer renews the certificates
#
#  What it does NOT do (see docs/DEPLOY_HTTPS.md, step 4): edit the app's
#  .env files and rebuild. It never touches the database.
set -euo pipefail

WEB_DOMAIN="${1:-}"
API_DOMAIN="${2:-}"
EMAIL="${3:-}"

if [[ -z "$WEB_DOMAIN" || -z "$API_DOMAIN" || -z "$EMAIL" ]]; then
  echo "usage: sudo bash deploy/setup-https.sh <web-domain> <api-domain> <email>" >&2
  exit 1
fi

domain_re='^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
for d in "$WEB_DOMAIN" "$API_DOMAIN"; do
  if [[ ! "$d" =~ $domain_re ]]; then
    echo "not a domain name: $d" >&2
    exit 1
  fi
done

if [[ $EUID -ne 0 ]]; then
  echo "run with sudo" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TEMPLATE="$SCRIPT_DIR/nginx/smartmartkart.conf.template"
SITE=/etc/nginx/sites-available/smartmartkart.conf

echo "==> Installing nginx and certbot"
apt-get update -y
apt-get install -y nginx certbot python3-certbot-nginx

mkdir -p /var/www/certbot

echo "==> Temporary HTTP site for the certificate challenge"
cat > "$SITE" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $WEB_DOMAIN $API_DOMAIN;
    location /.well-known/acme-challenge/ { root /var/www/certbot; }
    location / { return 404; }
}
EOF
ln -sf "$SITE" /etc/nginx/sites-enabled/smartmartkart.conf
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

echo "==> Issuing certificates"
for d in "$WEB_DOMAIN" "$API_DOMAIN"; do
  certbot certonly --webroot -w /var/www/certbot -d "$d" \
    --email "$EMAIL" --agree-tos --non-interactive --keep-until-expiring     --deploy-hook "systemctl reload nginx"
done

echo "==> Installing the SmartMartKart site"
sed -e "s/__WEB_DOMAIN__/$WEB_DOMAIN/g" -e "s/__API_DOMAIN__/$API_DOMAIN/g" "$TEMPLATE" > "$SITE"
nginx -t
systemctl reload nginx

echo "==> Renewal check"
certbot renew --dry-run

cat <<EOF

Done. https://$WEB_DOMAIN and https://$API_DOMAIN are live in front of
ports 9989 and 9988. Now finish docs/DEPLOY_HTTPS.md step 4 (the .env
changes + rebuild), then close 9988/9989 to the internet.
EOF
