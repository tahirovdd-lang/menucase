#!/bin/sh
set -eu
mkdir -p "${MENUCASE_DATA_DIR:-/app/data}" "${MENUCASE_STORAGE_DIR:-/app/data/objects}"
: "${PORT:=3000}"
: "${HOST:=0.0.0.0}"
export PORT HOST
if [ -z "${BOT_TOKEN:-${TELEGRAM_BOT_TOKEN:-}}" ]; then
  echo "MenuCase: BOT_TOKEN is missing; refusing to start Telegram bot" >&2
  exit 1
fi
if [ -z "${MENUCASE_SITE_URL:-}" ]; then
  echo "MenuCase: MENUCASE_SITE_URL is missing; set public HTTPS URL in BotHost variables" >&2
  exit 1
fi
/opt/menucase-venv/bin/python -m bot.main &
bot_pid=$!
node local.mjs &
web_pid=$!
stop_all() {
  kill "$bot_pid" "$web_pid" 2>/dev/null || true
  wait "$bot_pid" "$web_pid" 2>/dev/null || true
}
trap 'stop_all; exit 0' INT TERM
while kill -0 "$bot_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do
  sleep 2
done
echo "MenuCase: one process stopped; shutting down both" >&2
stop_all
exit 1
