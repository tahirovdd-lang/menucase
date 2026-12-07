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
# Translator setup runs separately and is not required for the menu to start.
translator_pid=""
if [ "${MENUCASE_LOCAL_TRANSLATION:-1}" != "0" ]; then
  (while ! python3 /app/translation/prepare.py; do sleep 300; done) &
  translator_pid=$!
fi
# Use the same persistent signing key and the internal network for the co-hosted bot.
# This avoids intermittent public-proxy errors for signed bot requests.
if [ -z "${REGISTRATION_BOT_PUBLIC_KEY:-}" ]; then
  REGISTRATION_BOT_PUBLIC_KEY=$(/opt/menucase-venv/bin/python -c 'from base64 import b64encode; from bot.main import registration_key; print(b64encode(registration_key().public_key().public_bytes_raw()).decode())')
  export REGISTRATION_BOT_PUBLIC_KEY
fi
export MENUCASE_INTERNAL_API="http://127.0.0.1:${PORT}/api/registration-bot"
/opt/menucase-venv/bin/python -m bot.main &
bot_pid=$!
node local.mjs &
web_pid=$!
stop_all() {
  kill "$bot_pid" "$web_pid" 2>/dev/null || true
  if [ -n "$translator_pid" ]; then kill "$translator_pid" 2>/dev/null || true; fi
  wait "$bot_pid" "$web_pid" 2>/dev/null || true
}
trap 'stop_all; exit 0' INT TERM
while kill -0 "$bot_pid" 2>/dev/null && kill -0 "$web_pid" 2>/dev/null; do
  sleep 2
done
echo "MenuCase: one process stopped; shutting down both" >&2
stop_all
exit 1

