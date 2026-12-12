#!/bin/bash

# =========================================================================
# 🚀 Production Deployment & Update Script for LMS Portal (lms.ele.zp.ua)
# =========================================================================

# Ensure script is run from the directory where it's located
cd "$(dirname "$0")"
set -euo pipefail

echo "==========================================="
echo " 🌐 Початок оновлення продуктового серверу"
echo "==========================================="

# 1. Pull latest code changes
echo "📥 [1/4] Отримання останніх змін з репозиторію Git..."
# upgrade_security.sh pulls before it backs up and edits .env.
if [ "${SKIP_PULL:-0}" != "1" ]; then
  git pull --ff-only
fi

# 2. Apply database migrations
echo "🗄️ [2/4] Застосування нових міграцій бази даних..."
# Applies only migrations that were not applied yet (see apply_migration.sh).
./apply_migration.sh

# Visit logs hold personal data: keep 180 days.
docker exec -i supabase-db-lms psql -U postgres -d postgres -tAc "SELECT 'Видалено старих записів візитів: ' || public.purge_old_visits(180);"

# Recreate every service whose config or .env values changed (ports, keys,
# GOTRUE_DISABLE_SIGNUP) and rebuild the api service.
docker compose up -d --build

# Wait until PostgREST has its schema cache and Kong reaches GoTrue.
./scripts/wait-stack.sh 180

# The api container must start and answer /api/health (otherwise nginx returns 502 on /api/*).
./scripts/check-api.sh 60

# Access rules must hold after every deploy.
./scripts/check-rls.sh

# 3. Build frontend assets
echo "📦 [3/4] Збирання продуктового фронтенду..."
if command -v npm &> /dev/null; then
    npm ci
    npm run build
    # The service_role key must never end up in the public bundle.
    node scripts/check-bundle.mjs dist
else
    echo "❌ Помилка: Node.js / npm не знайдено. Будь ласка, встановіть їх для збирання фронтенду."
    exit 1
fi

# 4. Copy built files to public directory (if not already there)
CURRENT_DIR=$(pwd)
TARGET_DIR="/opt/lms-portal"

echo "📂 [4/4] Оновлення статичних файлів..."
if [ "$CURRENT_DIR" != "$TARGET_DIR" ]; then
    echo "💡 Скрипт запущено не з $TARGET_DIR. Копіюємо збірку в $TARGET_DIR..."
    if [ -d "$TARGET_DIR" ]; then
        sudo rm -rf "$TARGET_DIR/dist"
        sudo cp -r dist "$TARGET_DIR/"
        echo "✅ Файли скопійовано в $TARGET_DIR/dist"
    else
        echo "⚠️ Попередження: Цільову папку $TARGET_DIR не знайдено. Якщо ви хостите сайт з іншої папки, переконайтеся, що Nginx налаштовано на $CURRENT_DIR/dist."
    fi
else
    echo "✅ Збірка знаходиться в $TARGET_DIR/dist. Додаткове копіювання не потрібне."
fi

# Check SMTP & SITE_URL env vars required for approval/entrance-test emails (never print values).
env_get() {
  [ -f .env ] && grep -E "^$1=" .env | tail -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true
}
MISSING_MAIL_VARS=()
for var in SITE_URL SMTP_USER SMTP_PASS; do
  [ -z "$(env_get "$var")" ] && MISSING_MAIL_VARS+=("$var")
done
if [ ${#MISSING_MAIL_VARS[@]} -gt 0 ]; then
  echo "⚠️ Попередження: у .env не заповнено: ${MISSING_MAIL_VARS[*]} — листи про схвалення та вхідне тестування не надсилатимуться."
else
  echo "✅ Змінні SITE_URL та SMTP у .env налаштовано."
fi

# Check that active Nginx config proxies /api/entrance/ (added in nginx.conf.template).
NGINX_SITE="/etc/nginx/sites-available/lms.conf"
if [ -f "$NGINX_SITE" ] && ! grep -q '/api/entrance/' "$NGINX_SITE"; then
  echo "⚠️ Попередження: у $NGINX_SITE відсутній блок location ^~ /api/entrance/."
  echo "   Оновіть конфіг Nginx із шаблону (з бекапом):"
  echo "   sudo cp $NGINX_SITE ${NGINX_SITE}.bak && sudo cp nginx.conf.template $NGINX_SITE && sudo nginx -t && sudo systemctl reload nginx"
fi

# Restarting nginx or reloading configuration
echo "🔄 Перезапуск конфігурації Nginx..."
if command -v systemctl &> /dev/null; then
    sudo nginx -t
    sudo systemctl reload nginx
    echo "✅ Конфігурацію Nginx успішно оновлено!"
else
    echo "⚠️ Попередження: Не вдалося перезавантажити Nginx через systemctl. Перевірте статус Nginx вручну."
fi

echo "==========================================="
echo " 🎉 Оновлення завершено!"
echo "==========================================="
