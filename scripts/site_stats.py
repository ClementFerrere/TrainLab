"""Visits of the public site (https://trainlab-app.github.io/), read from GoatCounter's API.

    .venv\\Scripts\\python scripts\\site_stats.py              (last 7 days)
    .venv\\Scripts\\python scripts\\site_stats.py --days 30
    .venv\\Scripts\\python scripts\\site_stats.py --json       (raw answers)

Needs a read-only API key in .env: GOATCOUNTER_TOKEN=... (GoatCounter -> user menu -> API ->
"New API key", permission "Read statistics" only). .env is ignored by git.
What is counted (js/public/stats.js): one view per page ("/load"; "/my/load" while a visitor
looks at their own data) and a few clicks as events ("import-done-export", "out-instagram").
GoatCounter counts visitors without cookies; numbers are visitors, not raw page loads.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

import truststore
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://trainlab.goatcounter.com"
PAGES = ["toprefs", "locations", "systems", "browsers", "sizes"]   # the "/api/v0/stats/{page}" lists


def api(token: str, path: str, **params) -> dict:
    time.sleep(0.35)   # the API allows 4 requests per second
    url = f"{SITE}/api/v0/{path}?{urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})}"
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--days", type=int, default=7)
    ap.add_argument("--json", action="store_true", help="print the raw API answers")
    a = ap.parse_args()

    load_dotenv(ROOT / ".env")
    token = os.environ.get("GOATCOUNTER_TOKEN", "").strip()
    if not token:
        sys.exit("GOATCOUNTER_TOKEN is missing from .env (GoatCounter -> API -> new key, 'Read statistics').")
    truststore.inject_into_ssl()   # Norton re-signs HTTPS on this PC: use the system store, never skip checks

    end = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
    start = end - timedelta(days=a.days)
    span = {"start": start.strftime("%Y-%m-%dT%H:%M:%SZ"), "end": end.strftime("%Y-%m-%dT%H:%M:%SZ")}
    out = {"period": span}
    try:
        out["total"] = api(token, "stats/total", **span)
        out["hits"] = api(token, "stats/hits", limit=100, group="day", **span)
        for page in PAGES:
            try:
                out[page] = api(token, f"stats/{page}", limit=15, **span)
            except urllib.error.HTTPError as e:
                out[page] = {"error": f"{e.code} {e.reason}"}
    except urllib.error.HTTPError as e:
        sys.exit(f"GoatCounter answered {e.code} {e.reason}: {e.read().decode(errors='replace')[:300]}")

    if a.json:
        print(json.dumps(out, indent=2, ensure_ascii=False))
        return

    tot = out["total"]
    print(f"TrainLab site, {start:%d %b} to {end:%d %b %Y} (UTC)")
    print(f"  visitors: {tot.get('total', 0)}   ·   events: {tot.get('total_events', 0)}")
    days = [(s.get("day"), s.get("daily", 0)) for s in tot.get("stats") or []]
    if days:
        print("  per day:  " + "  ".join(f"{d[5:]} {n}" for d, n in days if d))
    hits = out["hits"].get("hits") or []
    for label, rows in (("Pages", [h for h in hits if not h.get("event")]), ("Clicks", [h for h in hits if h.get("event")])):
        print(f"\n{label}")
        for h in sorted(rows, key=lambda h: -h.get("count", 0)):
            print(f"  {h.get('count', 0):>5}  {h.get('path', '')}  ({h.get('title', '')})")
        if not rows:
            print("  none")
    for page in PAGES:
        res = out[page]
        print(f"\n{page}")
        if "error" in res:
            print(f"  ({res['error']})")
            continue
        rows = [s for s in res.get("stats") or [] if s.get("count")]
        for s in rows:
            print(f"  {s['count']:>5}  {s.get('name') or s.get('id') or '(unknown / direct)'}")
        if not rows:
            print("  none")


if __name__ == "__main__":
    main()
