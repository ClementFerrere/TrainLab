"""Runner card (public edition): six abilities rated 0-100 against runners in general, and a
runner type read from the shape of the profile.

Unlike the Runner Matrix (matrix.py: percentiles of your own history, 100 = your best self),
a rating here is an estimated percentile among regular runners who train with a GPS watch:
50 = the middle of that population, 90 = better than 9 runners in 10. The population is not
measured: each ability is modelled as a normal (or log-normal) distribution set by a median
and a 90th percentile, chosen from race-result distributions and common physiology norms.
They are estimates, and the page says so.

  speed       best 5-min grade-adjusted speed, last 90 days                km/h
  endurance   best 60-min grade-adjusted speed, last 180 days              km/h
  durability  median cardiac drift at constant pace, runs >= 1 h, 90 days  bpm/h (lower = better)
  engine      Garmin VO2max (last 60 days), else Daniels' VDOT from the best 20 min (90 days)
  volume      running km per week over the last 12 weeks
  recovery    resting HR and sleep score, 28-day means (full Garmin export only)
"""
from __future__ import annotations

import math
from datetime import date

import numpy as np
import pandas as pd

from .. import db
from . import profile

Z90 = 1.2816  # standard normal quantile of the 90th percentile

# key -> (scale, median, 90th percentile); for "lower is better" abilities the 90th
# percentile is below the median.
NORMS = {
    "speed": ("log", 13.0, 16.5),
    "endurance": ("log", 11.0, 14.0),
    "durability": ("lin", 3.5, 1.0),
    "engine": ("lin", 47.0, 57.0),
    "volume": ("log", 20.0, 55.0),
    "rhr": ("lin", 55.0, 45.0),
    "sleep": ("lin", 74.0, 85.0),
}
AXES = ["speed", "endurance", "durability", "engine", "volume", "recovery"]
# the type each ability gives when it stands out
TYPE_OF = {"speed": "rocket", "endurance": "diesel", "durability": "rock", "engine": "engine",
           "volume": "machine", "recovery": "phoenix"}


def rate(key: str, x: float | None) -> int | None:
    if x is None or not np.isfinite(x):
        return None
    scale, med, p90 = NORMS[key]
    if scale == "log":
        if x <= 0:
            return 1
        z = Z90 * (math.log(x) - math.log(med)) / (math.log(p90) - math.log(med))
    else:
        z = Z90 * (x - med) / (p90 - med)
    return int(round(min(99.0, max(1.0, 50 * (1 + math.erf(z / math.sqrt(2)))))))


def vdot(speed_ms: float, minutes: float) -> float:
    """Daniels & Gilbert: VO2 cost of the speed over the share of VO2max a race of that length uses."""
    v = speed_ms * 60
    vo2 = -4.60 + 0.182258 * v + 0.000104 * v * v
    share = 0.8 + 0.1894393 * math.exp(-0.012778 * minutes) + 0.2989558 * math.exp(-0.1932605 * minutes)
    return vo2 / share


def _load() -> dict:
    with db.session() as c:
        drift = pd.read_sql("SELECT ri.drift_hr, a.date FROM run_insights ri JOIN activities a ON a.id = ri.activity_id "
                            "WHERE ri.drift_hr IS NOT NULL AND a.moving_time >= 3600", c)
        vo2 = pd.read_sql("SELECT date, vo2max FROM activities WHERE sport='run' AND vo2max IS NOT NULL ORDER BY date", c)
        runs = pd.read_sql("SELECT date, distance FROM activities WHERE sport='run' AND COALESCE(is_parent, 0) = 0", c)
        well = pd.read_sql("SELECT date, resting_hr, sleep_score FROM daily_wellness", c)
    for df in (drift, vo2, runs, well):
        if not df.empty:
            df["date"] = pd.to_datetime(df["date"])
    return {"curves": profile.curve_frame(0), "drift": drift, "vo2": vo2, "runs": runs, "well": well}


def _window(df: pd.DataFrame, d: pd.Timestamp, days: int) -> pd.DataFrame:
    return df[(df["date"] > d - pd.Timedelta(days=days)) & (df["date"] <= d)] if not df.empty else df


def raw_at(ctx: dict, d: pd.Timestamp) -> dict:
    """The raw value behind each ability on day d (None when the data can't tell)."""
    r: dict = {}
    curves = ctx["curves"]
    e90 = profile.envelope(curves, d, 90) if not curves.empty else pd.Series(dtype=float)
    e180 = profile.envelope(curves, d, 180) if not curves.empty else pd.Series(dtype=float)
    r["speed"] = float(e90[300]) * 3.6 if 300 in e90.index and pd.notna(e90[300]) else None
    r["endurance"] = float(e180[3600]) * 3.6 if 3600 in e180.index and pd.notna(e180[3600]) else None
    dr = _window(ctx["drift"], d, 90)
    r["durability"] = float(dr["drift_hr"].median()) if len(dr) >= 2 else None
    vo = _window(ctx["vo2"], d, 60)
    if len(vo):
        r["engine"], r["engine_source"] = float(vo["vo2max"].iloc[-1]), "vo2max"
    elif 1200 in e90.index and pd.notna(e90[1200]):
        r["engine"], r["engine_source"] = vdot(float(e90[1200]), 20), "vdot"
    else:
        r["engine"] = None
    # weekly km over the last 12 weeks, or over the span the data covers (a few imported
    # files): at least 2 weeks of history
    r["volume"] = None
    if len(ctx["runs"]):
        span = min(84, (d - ctx["runs"]["date"].min()).days + 1)
        if span >= 14:
            runs = _window(ctx["runs"], d, span)
            r["volume"] = float(runs["distance"].fillna(0).sum()) / 1000 / (span / 7)
    w = _window(ctx["well"], d, 28)
    r["rhr"] = float(w["resting_hr"].mean()) if w["resting_hr"].notna().sum() >= 10 else None
    r["sleep"] = float(w["sleep_score"].mean()) if w["sleep_score"].notna().sum() >= 10 else None
    return r


def ratings(raw: dict) -> dict:
    out = {k: rate(k, raw.get(k)) for k in ("speed", "endurance", "durability", "engine", "volume")}
    rec = [x for x in (rate("rhr", raw.get("rhr")), rate("sleep", raw.get("sleep"))) if x is not None]
    out["recovery"] = int(round(float(np.mean(rec)))) if rec else None
    return out


def runner_type(rt: dict) -> dict | None:
    rated = sorted(((k, v) for k, v in rt.items() if v is not None), key=lambda kv: -kv[1])
    if len(rated) < 3:
        return None
    (k1, v1), (k2, v2) = rated[0], rated[1]
    third = rated[2][1]
    if len(rated) >= 4 and v1 - rated[-1][1] <= 10:
        key = "allrounder"
    elif {k1, k2} == {"speed", "endurance"} and v1 - v2 <= 6 and v2 - third >= 3:
        key = "gazelle"
    else:
        key = TYPE_OF[k1]
    return {"key": key, "strength": k1, "weakness": rated[-1][0]}


@db.cached_by_signature
def _card_frame() -> pd.DataFrame:
    ctx = _load()
    now = pd.Timestamp(date.today())
    cur, past = ratings(raw_at(ctx, now)), ratings(raw_at(ctx, now - pd.Timedelta(days=182)))
    rated = [v for v in cur.values() if v is not None]
    rated_past = [past[k] for k, v in cur.items() if v is not None and past[k] is not None]
    card = {
        "axes": [{"key": k, "rating": cur[k], "rating_6m": past[k]} for k in AXES],
        "type": runner_type(cur),
        "overall": int(round(float(np.mean(rated)))) if len(rated) >= 3 else None,
        "overall_6m": int(round(float(np.mean(rated_past)))) if len(rated_past) >= 3 else None,
        "as_of": now.date().isoformat(),
    }
    return pd.DataFrame([{"c": card}])


def card() -> dict:
    return _card_frame().iloc[0]["c"]
