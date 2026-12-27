"""Build the public site (static files for GitHub Pages) into dist/site/.

    .venv\\Scripts\\python scripts\\build_site.py            (then scripts\\deploy_site.py)

What goes in:
  - the public edition (frontend/public.html and its scripts and styles), in a folder
    named after a hash of its content, so a new version never mixes with a cached one;
  - the sample athlete: snapshots of the API on data/demo.db, the synthetic dataset of
    scripts/demo_data.py (regenerated here when it does not end today). The browser
    moves every date forward, so the demo stays current between two builds;
  - backend/ as a zip: run in the visitor's browser (Pyodide) on their own files;
  - the GoatCounter tag: anonymous visit counts, no cookies (see js/public/stats.js).

Nothing is read from data/sport.db or data/fit: the site holds no personal data.
The demo server must be stopped (data/demo.db is rewritten when stale).
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import zipfile
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONT = ROOT / "frontend"
OUT = ROOT / "dist" / "site"
SITE_URL = "https://trainlab-app.github.io/"   # where scripts/deploy_site.py publishes it
STATS_URL = "https://trainlab.goatcounter.com/count"   # GoatCounter: anonymous visit counts, no cookies
DETAIL_DAYS = 122          # sessions of the sample athlete that can be opened (plus all races)
ROUTE_DAYS = 400           # route wall thumbnails
ROUTE_POINTS = 48

os.environ["SPORT_DEMO"] = "1"   # data/demo.db only
os.environ["SPORT_QA"] = "1"     # and no Strava enrichment, whatever the cache holds
sys.path.insert(0, str(ROOT))


def demo_is_current() -> bool:
    path = ROOT / "data" / "demo.db"
    if not path.exists():
        return False
    with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as c:
        last = c.execute("SELECT MAX(date) FROM activities").fetchone()[0]
    return bool(last) and last >= (date.today() - timedelta(days=1)).isoformat()


def dump(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")


def snapshots(dest: Path) -> dict:
    from backend import app as server, config

    assert config.DB_PATH.name == "demo.db", config.DB_PATH  # never the athlete's own database
    files = {
        "cockpit.json": server.cockpit(),
        "readiness.json": server.readiness_api(),
        "load.json": server.load(),
        "wellness.json": server.wellness(),
        "performance.json": server.perf(),
        "profile_card.json": server.profile_card(),
        "profile_predictions.json": server.profile_predictions(),
        "profile_curves.json": server.profile_curves(),
        "profile_engine.json": server.profile_engine(),
    }
    acts = server.activities(limit=100000)
    files["activities.json"] = acts
    since = (date.today() - timedelta(days=ROUTE_DAYS)).isoformat()
    routes = []
    for r in server.routes(limit=100000):
        if r["date"] >= since and r.get("route"):
            step = max(1, len(r["route"]) // ROUTE_POINTS)
            r["route"] = [[round(a, 4), round(b, 4)] for a, b in r["route"][::step]]
            routes.append(r)
    files["routes.json"] = routes
    for name, obj in files.items():
        dump(dest / name, obj)

    cut = (date.today() - timedelta(days=DETAIL_DAYS)).isoformat()
    detail = [a["id"] for a in acts if a["date"] >= cut or a.get("is_race")]
    for aid in detail:
        one = server.activity(aid)
        st = one.get("streams") or {}
        if st and max(len(v) for v in st.values()) > 800:  # 800 points draw the same charts
            one["streams"] = {k: v[::2] for k, v in st.items()}
            one["stream_step"] = one.get("stream_step", 1) * 2
        dump(dest / "act" / f"{aid}.json", {"detail": one, "intervals": server.activity_intervals(aid),
                                            "insights": server.activity_insights(aid)})
    manifest = {"today": date.today().isoformat(), "activities": len(acts), "details": len(detail)}
    dump(dest / "manifest.json", manifest)
    return manifest


def backend_zip() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted((ROOT / "backend").rglob("*.py")):
            if "__pycache__" not in p.parts:
                z.write(p, p.relative_to(ROOT).as_posix())
    return buf.getvalue()


def digest(folder: Path) -> str:
    h = hashlib.sha256()
    for p in sorted(folder.rglob("*")):
        if p.is_file():
            h.update(p.relative_to(folder).as_posix().encode())
            h.update(p.read_bytes())
    return h.hexdigest()[:10]


def page(version: str) -> str:
    html = (FRONT / "public.html").read_text(encoding="utf-8")
    assets = f"assets/{version}/"
    boot = ('<script>window.TRAINLAB_SITE = { assets: "%s" };\n'
            '  document.documentElement.lang = localStorage.getItem("trainlab.lang")\n'
            '    || ((navigator.language || "").slice(0, 2) === "fr" ? "fr" : "en");</script>' % assets)
    meta = ('<meta name="description" content="Your training, explained: readiness, injury risk, fitness and sleep from your '
            'Garmin or FIT files. Free, private, analysed in your browser.">\n'
            '  <meta property="og:title" content="TrainLab: your training, explained">\n'
            '  <meta property="og:description" content="Readiness, injury risk, fitness and sleep from your own files. '
            'Free and private: your files never leave your browser.">\n'
            '  <meta property="og:type" content="website">\n'
            f'  <meta property="og:url" content="{SITE_URL}">\n'
            f'  <meta property="og:image" content="{SITE_URL}og.png">\n'
            '  <meta property="og:image:width" content="1200">\n'
            '  <meta property="og:image:height" content="630">\n'
            '  <meta name="twitter:card" content="summary_large_image">\n'
            '  <link rel="apple-touch-icon" href="apple-touch-icon.png">')
    # anonymous visit counts (js/public/stats.js counts each page and a few clicks itself)
    stats = (f'<script data-goatcounter="{STATS_URL}" data-goatcounter-settings=\'{{"no_onload": true, "no_events": true}}\'\n'
             '    async src="https://gc.zgo.at/count.js"></script>')
    html = html.replace('<html lang="__LANG__"', '<html lang="en"')
    html = html.replace("<title>TrainLab</title>", f"<title>TrainLab</title>\n  {meta}\n  {boot}\n  {stats}")
    html = re.sub(r'href="/(css|vendor)/([^"?]+)(\?v=__V__)?"', lambda m: f'href="{assets}{m[1]}/{m[2]}"', html)
    html = re.sub(r'src="/vendor/([^"]+)"', lambda m: f'src="{assets}vendor/{m[1]}"', html)
    html = re.sub(r'<script type="importmap">.*?</script>',
                  '<script type="importmap">{"imports": {"/js/": "./%sjs/"}}</script>' % assets, html, flags=re.S)
    assert "__V__" not in html and "__LANG__" not in html
    return html


def main() -> None:
    if not demo_is_current():
        print("Regenerating the demo data (about a minute)...")
        subprocess.run([sys.executable, str(ROOT / "scripts" / "demo_data.py")], check=True)
    if OUT.exists():
        shutil.rmtree(OUT)
    stage = OUT / "assets" / "_stage"
    for name in ("js", "css", "vendor"):
        shutil.copytree(FRONT / name, stage / name, ignore=shutil.ignore_patterns("__pycache__"))
    manifest = snapshots(stage / "demo")
    (stage / "py").mkdir()
    (stage / "py" / "trainlab.zip").write_bytes(backend_zip())
    version = digest(stage)
    stage.rename(OUT / "assets" / version)
    (OUT / "index.html").write_text(page(version), encoding="utf-8")
    (OUT / ".nojekyll").write_text("", encoding="utf-8")
    for img in (FRONT / "img").glob("*.png"):   # link preview and home-screen icon: stable URLs at the root
        shutil.copy2(img, OUT / img.name)
    size = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file()) / 1e6
    print(f"Site built in {OUT.relative_to(ROOT)}: version {version}, {manifest['activities']} sample sessions "
          f"({manifest['details']} with details), {size:.1f} MB")


if __name__ == "__main__":
    main()
