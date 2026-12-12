#!/bin/bash
# Waits until the api service answers GET /api/health with {"ok":true}.
# A container that crashes on start (missing file, missing env var) keeps
# restarting and nginx answers 502; this check stops the deploy instead.
#
#   scripts/check-api.sh [timeout_seconds]   (default 60)
set -uo pipefail
cd "$(dirname "$0")/.."

env_get() {
  [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true
}

TIMEOUT="${1:-60}"
API_PORT="$(env_get API_PORT)"
URL="http://127.0.0.1:${API_PORT:-54474}/api/health"
START=$(date +%s)

echo "⏳ Перевірка api-сервісу ($URL, до ${TIMEOUT} с)..."
while true; do
  BODY=$(curl -s --max-time 5 "$URL" || true)
  if printf '%s' "$BODY" | grep -q '"ok":true'; then
    echo "✅ api-сервіс працює: $BODY"
    exit 0
  fi
  if [ $(( $(date +%s) - START )) -ge "$TIMEOUT" ]; then
    echo "❌ api-сервіс не відповідає за ${TIMEOUT} с (відповідь: ${BODY:-немає})."
    echo "   Останні логи контейнера:"
    docker logs supabase-api-lms --tail 30 2>&1 | sed 's/^/   /'
    exit 1
  fi
  sleep 2
done
