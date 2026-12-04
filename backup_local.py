#!/usr/bin/env python3
"""Back up MenuCase local storage (.menu-data) without modifying the source."""
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import json
import sys

root = Path(__file__).resolve().parent
data = root / ".menu-data"
if not data.is_dir():
    sys.exit("No local .menu-data directory found. Nothing to back up.")
files = sorted(p for p in data.iterdir() if p.is_file() and p.suffix == ".json")
if not files:
    sys.exit("Local data directory is empty. Nothing to back up.")
target = root / "backups"
target.mkdir(exist_ok=True)
stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
output = target / f"menucase-local-{stamp}.zip"
with ZipFile(output, "x", ZIP_DEFLATED) as archive:
    for file in files:
        json.loads(file.read_text(encoding="utf-8"))
        archive.write(file, arcname=".menu-data/" + file.name)
print(f"Backup saved: {output} ({len(files)} records)")
print("Contains private restaurant, account, and session data; keep it secure.")
