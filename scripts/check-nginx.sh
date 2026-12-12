#!/bin/bash
# Checks that the active nginx site config has every `location` and
# `limit_req_zone` line from nginx.conf.template. A missing /api/... location
# falls through to `location ^~ /api/ { return 404; }`, so a new api route
# silently answers 404 until the config is updated.
#
#   scripts/check-nginx.sh            (NGINX_SITE overrides the config path)
# Exit codes: 0 = all present or config not found (skipped), 1 = lines missing.
set -uo pipefail
cd "$(dirname "$0")/.."

TEMPLATE="nginx.conf.template"
NGINX_SITE="${NGINX_SITE:-/etc/nginx/sites-available/lms.conf}"

if [ ! -f "$NGINX_SITE" ]; then
  echo "⚠️ Конфіг Nginx $NGINX_SITE не знайдено — перевірку маршрутів пропущено."
  exit 0
fi

# Collapse whitespace so indentation differences do not matter.
normalize() { sed -e 's/#.*//' -e 's/[[:space:]]\+/ /g' -e 's/^ //' -e 's/ $//' "$1"; }

ACTIVE="$(normalize "$NGINX_SITE")"
MISSING=()
while IFS= read -r line; do
  grep -qxF "$line" <<< "$ACTIVE" || MISSING+=("$line")
done < <(normalize "$TEMPLATE" | grep -E '^(location |limit_req_zone )')

if [ ${#MISSING[@]} -eq 0 ]; then
  echo "✅ Конфіг Nginx містить усі маршрути з $TEMPLATE."
  exit 0
fi

echo "❌ У $NGINX_SITE бракує рядків із $TEMPLATE:"
printf '   %s\n' "${MISSING[@]}"
echo "   Порівняйте конфіги та оновіть Nginx (з бекапом), потім запустіть деплой ще раз:"
echo "   diff $NGINX_SITE $TEMPLATE"
echo "   sudo cp $NGINX_SITE ${NGINX_SITE}.bak && sudo cp $TEMPLATE $NGINX_SITE && sudo nginx -t && sudo systemctl reload nginx"
exit 1
