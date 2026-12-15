"""Private MenuCase bot acquisition statistics, independent of login/order handling."""
import hashlib
import hmac
import logging
import re
import sqlite3
from datetime import datetime, timezone, timedelta

LOG = logging.getLogger("menucase")
TZ = timezone(timedelta(hours=5))
START = re.compile(r"^/start(?:@[A-Za-z0-9_]+)?(?:\s+(.+))?$", re.I)
LOGIN = re.compile(r"^mc_[a-f0-9]{32}$", re.I)


class BotMetrics:
    def __init__(self, directory, signing_key):
        self.path = directory / "hub-bot-metrics.sqlite3"
        self.key = hmac.new(signing_key, b"menucase-hub-bot-v1", hashlib.sha256).digest()
        self.ready = False
        self.initialize()

    def initialize(self):
        try:
            with sqlite3.connect(self.path, timeout=0.25) as db:
                db.execute("PRAGMA journal_mode=WAL")
                db.executescript("""
                    CREATE TABLE IF NOT EXISTS bot_users(
                      user_key TEXT PRIMARY KEY, first_day TEXT NOT NULL);
                    CREATE TABLE IF NOT EXISTS bot_events(
                      update_id INTEGER PRIMARY KEY, user_key TEXT NOT NULL,
                      day TEXT NOT NULL, is_start INTEGER NOT NULL);
                    CREATE INDEX IF NOT EXISTS bot_events_day_idx ON bot_events(day);
                """)
            self.ready = True
        except Exception:
            LOG.warning("MenuCase: bot metrics storage unavailable")

    def record(self, update):
        try:
            m = update.get("message", {})
            sender = m.get("from", {})
            uid, update_id = sender.get("id"), update.get("update_id")
            if m.get("chat", {}).get("type") != "private" or sender.get("is_bot"):
                return
            if type(uid) is not int or uid <= 0 or type(update_id) is not int or update_id < 0:
                return
            text = str(m.get("text") or "").strip()
            start = START.fullmatch(text)
            # Restaurant menu deep links and restaurant notification connections are not acquisition.
            if start and start.group(1) and not LOGIN.fullmatch(start.group(1)):
                return
            if re.match(r"^/connect(?:@[A-Za-z0-9_]+)?(?:\s|$)", text, re.I):
                return
            if not self.ready:
                self.initialize()
            if not self.ready:
                return
            user_key = hmac.new(self.key, str(uid).encode(), hashlib.sha256).hexdigest()
            day = datetime.now(TZ).date().isoformat()
            with sqlite3.connect(self.path, timeout=0.25) as db:
                # Repeated Telegram updates are idempotent.
                inserted = db.execute(
                    "INSERT OR IGNORE INTO bot_events(update_id,user_key,day,is_start) VALUES(?,?,?,?)",
                    (update_id,user_key,day,int(bool(start))),
                )
                if inserted.rowcount:
                    db.execute("INSERT OR IGNORE INTO bot_users(user_key,first_day) VALUES(?,?)", (user_key,day))
        except Exception:
            LOG.warning("MenuCase: bot metrics event unavailable")
