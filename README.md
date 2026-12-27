# TrainLab — your training lab

A **local** training cockpit for endurance athletes with a Garmin watch: sessions, FIT files, sleep, HRV and recovery, turned into dashboards and analyses (training load and form, backtested race predictions, runner profile, correlations, machine-learning models).

- **100 % local**: your data stays on your computer (SQLite database). The server only listens on `127.0.0.1`.
- **No Garmin password**: TrainLab connects through Garmin's official Personal API, with a revocable key you create yourself.
- **No build, no Node**: Python plus a web UI served locally.
- **English or French**: switch the whole interface in one click (EN / FR in the sidebar).

> *Français :* l'interface existe aussi en français, bouton **FR** en bas de la barre latérale.

> Personal project, not affiliated with Garmin or Strava. Each user connects with **their own** Garmin key (and, optionally, their own Strava application) and remains responsible for complying with their terms of use.

## Requirements

- Python **3.11 or newer** ([python.org](https://www.python.org/downloads/); on Windows, tick "Add python.exe to PATH").
- A Garmin watch and a Garmin Connect account.
- Windows, macOS or Linux.

## Getting started (3 steps)

1. **Install.** Download the project (*Code → Download ZIP*, or `git clone https://github.com/ClementFerrere/TrainLab.git`), then:
   - Windows: double-click `setup.bat`;
   - macOS / Linux: `./setup.sh`.

   This creates an isolated Python environment (`.venv`) with the exact versions pinned in `requirements.txt`.
2. **Start.**
   - Windows: double-click `TrainLab.bat`;
   - macOS / Linux: `./trainlab.sh`.

   The app opens at <http://127.0.0.1:8765>.
3. **Connect Garmin.** In **Settings & sources**, follow the 3 steps:
   - create a key on Garmin Connect (*Settings → Personal API Key*, <https://connect.garmin.com/app/settings/personalApiToken>);
   - pick an expiry (90 or 180 days recommended);
   - paste the key into TrainLab.

   The first sync fetches your whole history; allow a few tens of minutes for the FIT files.

That's it: max HR, zones and resting HR are taken from Garmin automatically. You can then add your race goals and adjust your settings in **Settings**.

**Want to look around before connecting your watch?**
- Windows: `TrainLab (demo).bat`;
- macOS / Linux: `./trainlab.sh --demo`.

This generates a fictional athlete and opens <http://127.0.0.1:8766>.

## What you can fill in (everything is optional except the Garmin key)

| Where | What |
|---|---|
| App → Settings | **Garmin Personal API key** (required), race goals, max / resting / threshold HR if you don't want Garmin's values |
| `.env` file (copy of `.env.example`) | `STRAVA_CLIENT_ID` / `STRAVA_CLIENT_SECRET` for the Strava enrichment; `TRAINLAB_HISTORY_YEARS` (how far back sleep/HRV history goes, 3 years by default); `SPORT_PORT` |

## Privacy and security

- Everything is stored in `data/` on your machine: the `sport.db` database, the original FIT files and the secrets. This folder is ignored by git, and so is `.env`.
- The Garmin key is checked with Garmin, then stored in `data/secrets/`. That folder is restricted to your user account: Windows ACLs, or `chmod 700` on macOS/Linux.
- The Garmin access token (24 h) stays in memory and is never written to disk.
- The only outgoing connections go to:
  - `personal.connectapi.garmin.com`;
  - `www.strava.com`, if you enable Strava;
  - OpenStreetMap map tiles: only the coordinates of the tiles on screen are requested, never your track.
- The public site (trainlab-app.github.io) counts visits anonymously with GoatCounter, without cookies: page names and a few button clicks (import started, outbound links), never a file or a value computed from it. The app you run locally counts nothing.
- The server only listens on `127.0.0.1` and checks the Host header (DNS-rebinding protection). Write requests require a dedicated header (CSRF protection).
- Dependencies are pinned.
- Python uses the operating system's certificate store (`truststore`), so it works behind antivirus software or proxies that inspect HTTPS, without ever turning TLS verification off.
- To revoke access: delete the key on Garmin Connect, then in Settings.

## Data sources

### Garmin — official Personal API (main source)

The sync runs every 30 minutes while TrainLab is open, and catches up automatically on the next start. It fetches:
- heart-rate zones;
- activities;
- sleep, HRV and daily summaries;
- the **original FIT file** of each session, archived in `data/fit/`, from which streams, laps, RPE and running dynamics are extracted.

The Personal API does not provide Garmin's *training readiness*, *training status*, VO2max history or race predictions. TrainLab computes its own equivalents (TSB form, acute:chronic ratio, VDOT, critical speed, its own readiness score). VO2max is read from the FIT files.

### Strava — optional, 7-day window

The 2026 Strava API policy forbids keeping API data for more than 7 days (§6.2), indexing it (§5.5) and using it with AI (§5.3). TrainLab follows these rules:
- names, descriptions, gear and kudos of recent sessions go into a separate table (`strava_cache`) that is purged automatically;
- this data is only displayed, never used in any computation.

Setup (a Strava subscription is required to create an application):
1. Create an app at <https://www.strava.com/settings/api> with *Authorization Callback Domain* = `127.0.0.1`.
2. Copy `.env.example` to `.env` and put your credentials in it.
3. Click *Connect Strava* in Settings.

## Pages

- **Cockpit**: today's form (TSB gauge), morning readiness, goal countdown with prediction, last night, current week, fitness/fatigue, year heatmap, latest session.
- **Training log**: weekly volume per sport, calendar, filterable table, wall of routes. A session's detail shows:
  - the map and synchronized streams;
  - laps, zones and best efforts;
  - interval analysis and a comparison with similar sessions;
  - a button to mark a session as a race or to delete it from TrainLab.
- **Athlete profile**: Runner Matrix (6 axes), backtested race predictions, speed–duration curve with records, durability, pace ↔ HR engine.
- **Load & goals**: PMC (CTL/ATL/TSB), risk (ACWR, monotony), volume, goals, Daniels paces, critical speed, aerobic efficiency.
- **Sleep & recovery**: sleep windows, stages, HRV with its reference range, resting HR, Body Battery, stress, readiness.
- **ML predictions**: tonight's HRV, sleep score and resting HR, feel of your next session, HRV warning, measured effects. Every model is honestly compared with a naive baseline.
- **Lab**: X/Y explorer with time lag, correlation matrix, automatic discovery (Benjamini-Hochberg correction).

## Methods

**Load and form**

| Metric | Definition |
|---|---|
| Load (hrTSS) | Second-by-second Banister TRIMP on HR, normalized so that 1 h at threshold = 100. Falls back on average HR, then on a per-sport estimate. |
| CTL / ATL / TSB | Exponential averages over 42 d (fitness) and 7 d (fatigue). TSB = previous day's CTL − ATL. |
| ACWR | 7-day / 28-day average load. The 0.8–1.3 zone is the classic "sweet spot": a debated indicator, not an oracle. |
| EF / cardiac drift | Grade-adjusted speed (Minetti) per heartbeat; drift at constant pace on long runs. |

**Race predictions.** Five estimators, each **backtested** on your own races: for every past race, the model is replayed the day before, using earlier data only.

| Model | Principle |
|---|---|
| VDOT (Daniels) | best efforts of 1 mile or more over 90 days |
| Personal Riegel | exponent fitted on your races |
| Critical speed | CS and D′ on your speed–duration curve, 2 to 7 min efforts |
| Cardiac engine | your speed at the HR you hold in races, calibrated on your races |
| Key sessions | your best long-interval session of the last 6 weeks × your race / interval ratio |

The ensemble is weighted by the error measured on races of similar distance, leave-one-out. Garmin rarely flags races: TrainLab detects them (standard distance, race HR, no stops), and you can correct it by hand.

**Speed–duration curve.** Best speed held for each duration (15 s → 2 h), adjusted for net elevation. Excluded:
- windows that are too steep or contain stops;
- speeds beyond world records;
- sustained segments without running cadence (a bike or a vehicle with the watch in run mode).

**Runner Matrix.** 6 axes scored as percentiles of your own history (100 = your best level): speed, endurance, resilience, physiology, economy, recovery. With a comparison to 6 months ago and an archetype.

**Readiness.** How last night (HRV, resting HR, sleep, Body Battery, overnight stress) compares with your previous 28 days, plus the divergence between how your sessions felt and those signals.

**Machine learning** (`backend/analytics/ml.py`, scikit-learn):
- only information known before the predicted moment is used;
- chronological split: the most recent 25 % as test set, with a 7-day gap;
- model selection by time-series cross-validation on the training set only;
- systematic comparison with naive baselines;
- for nights, the model predicts the deviation from the 7-night average;
- Garmin's "whole day" signals (stress, Body Battery), which run until midnight and overlap the predicted night, are excluded.

**Convention.** A night is dated by the morning it ends (like Garmin). Correlations and measured effects are descriptive, not causal.

## Digging further in Jupyter

```python
import sqlite3, pandas as pd
con = sqlite3.connect("data/sport.db")   # from the project folder
acts = pd.read_sql("select * from activities", con)          # 1 row per session
met  = pd.read_sql("select * from activity_metrics", con)    # load, zones, EF
well = pd.read_sql("select * from daily_wellness", con)      # 1 row per day (sleep, HRV, resting HR…)
```

Streams are in `streams.data` (zlib-compressed JSON): `json.loads(zlib.decompress(blob))`. The analysis functions can be reused, e.g. `backend.analytics.load.daily_frame()` and `backend.analytics.lab.daily_features()`.

## Architecture

```
backend/   FastAPI (127.0.0.1 only) + SQLite
  garmin.py        Garmin Personal API client + sync
  fit.py           FIT parsing (official Garmin SDK) + best efforts
  strava.py        OAuth + compliant 7-day cache
  analytics/       load, performance, predictions, profile, readiness, intervals, lab, ML
frontend/  no-build HTML/JS, bundled ECharts + Leaflet (no CDN)
  js/i18n.js       t() / tn(): English source strings, French in js/locales/fr/
scripts/   demo_data.py (fictional athlete for the demo and the tests)
tests/     simulated Garmin sync, every API endpoint, translation checks
data/      created on first start — your data, never versioned
```

Tests (with the Python from `.venv`): `python scripts/demo_data.py`, then `python tests/test_api_smoke.py`, `python tests/test_garmin_pipeline.py` and `python tests/test_i18n.py`.

**Translations.** UI strings are written in English in the code and wrapped in `t("…")`; their French lives in `frontend/js/locales/fr/` (one file per page), keyed by the English text. The backend only sends English. `tests/test_i18n.py` checks that every string has its translation.

Garmin's Personal API documentation: <https://developer.garmin.com/gc-developer-program/personal/>.

## License

See [LICENSE](LICENSE).
