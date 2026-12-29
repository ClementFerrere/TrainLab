"""In-browser edition: the public site runs this backend inside the visitor's browser
(Pyodide) to analyse their own files. Nothing is uploaded: files are read locally, the
database lives in the browser's memory and, if they keep it, in its storage.

Two ways in:
  - FIT files (any device): the JS side decodes them with Garmin's FIT SDK and hands
    the messages over here (import_fit), in the Python SDK's shape;
  - a Garmin account export: activity summaries, sleep, HRV and daily summaries
    (import_export_json), plus the original FIT files it contains.
finish() then runs the same post-processing as a Garmin sync, and api() answers the
frontend's /api/... requests from backend.app's own route table.

Install backend.browser_stubs before importing this module. Never used by the local app."""
from __future__ import annotations

import inspect
import json
import re
import sqlite3
from datetime import date, datetime, timedelta, timezone
from typing import Any
from urllib.parse import parse_qsl, urlsplit

from . import app as server
from . import config, db, fit, garmin
from .analytics import card, intervals, matrix, predict, profile
from .analytics import load as load_model

FIT_EPOCH = datetime(1989, 12, 31)          # FIT local_date_time origin (naive, local time)
DATETIME_FIELDS = ("timestamp", "start_time", "time_created")
NAMES: dict[str, Any] = {}                   # generated session names, in the visitor's language


def setup(names_json: str = "{}") -> None:
    """Create (or open) the database. names: {"parts": {morning: "Morning {sport}", ...}, "sports": {run: "Run", ...}}."""
    NAMES.update(json.loads(names_json))
    db.init_db()


# --------------------------------------------------------------------------- FIT files

FIT_TYPES = {  # (sport, sub_sport) -> Garmin activity type key (see garmin.normalize_sport)
    ("running", "trail"): "trail_running", ("running", "treadmill"): "treadmill_running",
    ("running", "track"): "track_running", ("running", "virtual_activity"): "virtual_run",
    ("cycling", "indoor_cycling"): "indoor_cycling", ("cycling", "road"): "road_biking",
    ("cycling", "mountain"): "mountain_biking", ("cycling", "gravel_cycling"): "gravel_cycling",
    ("cycling", "virtual_activity"): "virtual_ride", ("swimming", "lap_swimming"): "lap_swimming",
    ("swimming", "open_water"): "open_water_swimming", ("training", "strength_training"): "strength_training",
    ("training", "cardio_training"): "indoor_cardio", ("training", "yoga"): "yoga", ("training", "pilates"): "pilates",
}


def _dt(v: Any) -> datetime | None:
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    if isinstance(v, (int, float)):  # epoch milliseconds (JS Date)
        return datetime.fromtimestamp(v / 1000, tz=timezone.utc)
    return None


def _restore(messages: dict) -> dict:
    """JS-decoded messages: date-time fields arrive as epoch milliseconds."""
    for rows in messages.values():
        for r in rows if isinstance(rows, list) else []:
            for f in DATETIME_FIELDS:
                if f in r:
                    r[f] = _dt(r[f])
    return messages


def _type_key(sport: Any, sub: Any) -> str:
    sport, sub = str(sport or "generic"), str(sub or "generic")
    if sport == "racket":  # sub-sports: padel, squash, badminton, pickleball, table_tennis...
        return sub if sub != "generic" else "racquet"
    return FIT_TYPES.get((sport, sub)) or sport


def _name(sport: str, local: datetime) -> str:
    h = local.hour
    part = "morning" if 5 <= h < 12 else "afternoon" if 12 <= h < 18 else "evening" if 18 <= h < 23 else "night"
    label = (NAMES.get("sports") or {}).get(sport) or sport.capitalize()
    return ((NAMES.get("parts") or {}).get(part) or "{sport}").replace("{sport}", label)


def _local_offset(messages: dict, start: datetime, fallback_min: float | None) -> timedelta:
    """Device clock offset from the activity message (local_timestamp - timestamp)."""
    act = (messages.get("activity_mesgs") or [{}])[0]
    ts, lt = _dt(act.get("timestamp")), act.get("local_timestamp")
    if ts and isinstance(lt, (int, float)):
        off = (FIT_EPOCH + timedelta(seconds=lt)) - ts.replace(tzinfo=None)
        q = round(off.total_seconds() / 900) * 900  # time zones come in quarter hours
        if abs(q) <= 14 * 3600:
            return timedelta(seconds=q)
    return timedelta(minutes=fallback_min or 0)


def _summary(sess: dict, messages: dict, aid: int, tz_min: float | None) -> dict:
    """A Garmin-API-shaped activity summary built from the FIT session message, so that
    garmin.upsert_activity maps it exactly like a synced activity."""
    start = _dt(sess.get("start_time"))
    local = (start + _local_offset(messages, start, tz_min)).replace(tzinfo=None)
    tk = _type_key(sess.get("sport"), sess.get("sub_sport"))
    sport = garmin.normalize_sport(tk)
    cad = sess.get("avg_running_cadence") or sess.get("avg_cadence")
    semi = fit.SEMICIRCLE
    lat, lng = sess.get("start_position_lat"), sess.get("start_position_long")
    has_gps = any(r.get("position_lat") is not None for r in messages.get("record_mesgs", [])[:600])
    scaled = lambda k, f: sess[k] * f if isinstance(sess.get(k), (int, float)) else None
    return {
        "activityId": aid,
        "activityName": _name(sport, local),
        "activityType": {"typeKey": tk},
        "startTimeLocal": local.isoformat(sep=" ", timespec="seconds"),
        "startTimeGMT": start.replace(tzinfo=None).isoformat(sep=" ", timespec="seconds"),
        "distance": sess.get("total_distance"),
        "movingDuration": sess.get("total_moving_time") or sess.get("total_timer_time"),
        "elapsedDuration": sess.get("total_elapsed_time"),
        "duration": sess.get("total_timer_time"),
        "elevationGain": sess.get("total_ascent"),
        "elevationLoss": sess.get("total_descent"),
        "averageSpeed": sess.get("enhanced_avg_speed") or sess.get("avg_speed"),
        "maxSpeed": sess.get("enhanced_max_speed") or sess.get("max_speed"),
        "averageHR": sess.get("avg_heart_rate"),
        "maxHR": sess.get("max_heart_rate"),
        "avgPower": sess.get("avg_power"),
        "normPower": sess.get("normalized_power"),
        "averageRunningCadenceInStepsPerMinute": (cad + (sess.get("avg_fractional_cadence") or 0)) * 2 if sport == "run" and cad else None,
        "averageBikingCadenceInRevPerMinute": cad if sport == "bike" else None,
        "averageSwimCadenceInStrokesPerMinute": cad if sport == "swim" else None,
        "calories": sess.get("total_calories"),
        "aerobicTrainingEffect": sess.get("total_training_effect"),
        "anaerobicTrainingEffect": sess.get("total_anaerobic_training_effect"),
        "activityTrainingLoad": sess.get("training_load_peak"),
        "avgVerticalOscillation": scaled("avg_vertical_oscillation", 0.1),   # mm -> cm
        "avgGroundContactTime": sess.get("avg_stance_time"),
        "avgStrideLength": scaled("avg_step_length", 0.1),                   # mm -> cm
        "avgVerticalRatio": sess.get("avg_vertical_ratio"),
        "avgRespirationRate": sess.get("enhanced_avg_respiration_rate"),
        "startLatitude": lat * semi if isinstance(lat, (int, float)) else None,
        "startLongitude": lng * semi if isinstance(lng, (int, float)) else None,
        "hasPolyline": has_gps,
        "poolLength": scaled("pool_length", 100),                            # m -> cm
    }


def _split_sessions(messages: dict) -> list[tuple[dict, dict]]:
    """One (session, messages) pair per session: a multisport file holds several."""
    sessions = [s for s in messages.get("session_mesgs") or [] if _dt(s.get("start_time"))]
    if len(sessions) <= 1:
        return [(sessions[0], messages)] if sessions else []
    out = []
    for s in sessions:
        a = _dt(s["start_time"])
        b = a + timedelta(seconds=s.get("total_elapsed_time") or 0)
        inside = lambda rows, key: [r for r in rows if (t := r.get(key)) is not None and a <= t <= b]
        part = dict(messages)
        part["session_mesgs"] = [s]
        part["record_mesgs"] = inside(messages.get("record_mesgs") or [], "timestamp")
        part["lap_mesgs"] = inside(messages.get("lap_mesgs") or [], "start_time")
        out.append((s, part))
    return out


def import_fit(payload_json: str) -> list[dict]:
    """One decoded FIT file: {"messages": {...}, "tz_offset_min": n, "garmin_id": optional}.
    Returns one entry per session: {"id", "date", "sport"} or {"skipped": reason}."""
    p = json.loads(payload_json)
    messages = _restore(p["messages"])
    out = []
    for sess, part in _split_sessions(messages):
        start = _dt(sess["start_time"])
        aid = int(p.get("garmin_id") or 0) if len(messages.get("session_mesgs") or []) == 1 else 0
        aid = aid or _id_for_start(start) or int(start.timestamp())
        a = _summary(sess, part, aid, p.get("tz_offset_min"))
        sport = garmin.normalize_sport(a["activityType"]["typeKey"])
        try:
            parsed = fit.parse_messages(part, sport)
        except Exception as e:  # a corrupt file must not stop the import
            db.log("import", f"FIT {aid}: {type(e).__name__}: {e}", "warning")
            parsed = None
        with db.session() as c:
            known = c.execute("SELECT name, type_key FROM activities WHERE id=?", (aid,)).fetchone()
            if known is None:  # a summary from the Garmin export keeps its own name and type
                garmin.upsert_activity(c, a)
            sport = c.execute("SELECT sport FROM activities WHERE id=?", (aid,)).fetchone()["sport"]
            day = c.execute("SELECT date FROM activities WHERE id=?", (aid,)).fetchone()["date"]
            garmin.store_fit(c, aid, sport, day, parsed)
        out.append({"id": aid, "date": day, "sport": sport})
    return out or [{"skipped": "no session"}]


def _id_for_start(start: datetime) -> int | None:
    """An activity already known from the export's summaries, started within a minute."""
    iso = lambda d: d.replace(tzinfo=None).isoformat(timespec="seconds") + "Z"
    with db.session() as c:
        r = c.execute("SELECT id FROM activities WHERE start_utc BETWEEN ? AND ? ORDER BY ABS(julianday(start_utc) - julianday(?)) LIMIT 1",
                      (iso(start - timedelta(seconds=60)), iso(start + timedelta(seconds=60)), iso(start)[:-1])).fetchone()
    return r["id"] if r else None


# --------------------------------------------------------------------------- Garmin account export
# Garmin documents no schema; field names and units come from open-source parsers of
# real exports (2020-2026). Units differ from the Connect API: durations in ms,
# distances in cm, speeds in cm/ms, timestamps in epoch ms.

TZ: dict[str, timedelta] = {}   # calendar day -> UTC offset, from the daily summaries


def _num(v: Any) -> float | None:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _day(v: Any) -> str | None:
    if isinstance(v, dict):  # older exports: {"date": "..."}
        v = v.get("date")
    if isinstance(v, str) and re.match(r"\d{4}-\d{2}-\d{2}", v):
        return v[:10]
    if isinstance(v, str):  # older exports: "Mar 15, 2022 11:00:00 PM"
        for fmt in ("%b %d, %Y %I:%M:%S %p", "%b %d, %Y"):
            try:
                return datetime.strptime(v, fmt).date().isoformat()
            except ValueError:
                pass
    return None


def _when(v: Any) -> datetime | None:
    """Epoch ms, or an ISO string without zone ("2019-08-04T20:28:00.0"): naive."""
    if _num(v) is not None:
        return datetime.fromtimestamp(v / 1000, tz=timezone.utc).replace(tzinfo=None)
    if isinstance(v, str):
        try:
            return datetime.fromisoformat(v.replace("Z", "").split(".")[0])
        except ValueError:
            return None
    return None


def _offset(day: str | None, at: datetime | None = None) -> timedelta:
    """UTC offset on that day: the export's own, else this browser's time zone."""
    if day in TZ:
        return TZ[day]
    at = at or (datetime.fromisoformat(day) if day else datetime.now())
    ts = at.replace(tzinfo=timezone.utc).timestamp()
    return datetime.fromtimestamp(ts) - datetime.fromtimestamp(ts, tz=timezone.utc).replace(tzinfo=None)


def _rows(text: str, key: str | None = None) -> list[dict]:
    data = json.loads(text)
    if isinstance(data, dict):
        data = [data]
    out = []
    for x in data if isinstance(data, list) else []:
        if key and isinstance(x, dict) and isinstance(x.get(key), list):
            out += [r for r in x[key] if isinstance(r, dict)]
        elif isinstance(x, dict) and not key:
            out.append(x)
    return out


def _export_activity(x: dict) -> dict | None:
    gmt, loc = _when(x.get("startTimeGmt") or x.get("beginTimestamp")), _when(x.get("startTimeLocal"))
    if not x.get("activityId") or not (gmt or loc):
        return None
    dur = {k: _num(x.get(k)) for k in ("duration", "elapsedDuration", "movingDuration")}
    dur = {k: (v / 1000 if v is not None else None) for k, v in dur.items()}           # ms -> s
    dist = _num(x.get("distance"))
    secs = dur["movingDuration"] or dur["duration"]
    # Exports use centimetres; guard against a file in metres (above 25 m/s is no human).
    cm = not (dist and secs and dist / secs <= 25)
    dist = dist / 100 if dist is not None and cm else dist
    elev = lambda k: (v / 100 if cm else v) if (v := _num(x.get(k))) is not None else None
    tk = x.get("activityType")
    tk = tk.get("typeKey") if isinstance(tk, dict) else tk
    cad = _num(x.get("avgDoubleCadence")) or ((_num(x.get("avgRunCadence")) or 0) * 2 or None)
    vosc = _num(x.get("avgVerticalOscillation"))
    kcal = _num(x.get("calories"))
    lat, lng = _num(x.get("startLatitude")), _num(x.get("startLongitude"))
    gps_ok = lat is not None and lng is not None and abs(lat) <= 90 and abs(lng) <= 180
    return {
        "activityId": int(x["activityId"]),
        "activityName": x.get("name"),
        "activityType": {"typeKey": str(tk or x.get("sportType") or "other").lower()},
        "eventType": {"typeKey": "race" if str(x.get("eventTypeId") or x.get("eventType") or "").lower() in ("race", "4") else ""},
        "isParent": bool(x.get("parent")),
        "startTimeLocal": (loc or gmt + _offset(None, gmt)).isoformat(sep=" ", timespec="seconds"),
        "startTimeGMT": (gmt or loc).isoformat(sep=" ", timespec="seconds"),
        "distance": dist,
        "movingDuration": dur["movingDuration"], "elapsedDuration": dur["elapsedDuration"], "duration": dur["duration"],
        "elevationGain": elev("elevationGain"), "elevationLoss": elev("elevationLoss"),
        "averageSpeed": dist / secs if dist and secs else None,
        "maxSpeed": (_num(x.get("maxSpeed")) or 0) * (10 if cm else 1) or None,          # cm/ms -> m/s
        "averageHR": _num(x.get("avgHr")), "maxHR": _num(x.get("maxHr")),
        "avgPower": _num(x.get("avgPower")), "normPower": _num(x.get("normPower")),
        "averageRunningCadenceInStepsPerMinute": cad,
        "averageBikingCadenceInRevPerMinute": _num(x.get("avgBikeCadence")),
        "averageSwimCadenceInStrokesPerMinute": _num(x.get("avgSwimCadence")),
        "calories": kcal / 4.184 if kcal else None,                                         # kJ -> kcal
        "aerobicTrainingEffect": _num(x.get("aerobicTrainingEffect")),
        "anaerobicTrainingEffect": _num(x.get("anaerobicTrainingEffect")),
        "activityTrainingLoad": _num(x.get("activityTrainingLoad")),
        "vO2MaxValue": _num(x.get("vO2MaxValue")),
        "avgVerticalOscillation": vosc / 10 if vosc and vosc > 30 else vosc,               # cm (mm in some files)
        "avgGroundContactTime": _num(x.get("avgGroundContactTime")),
        "avgStrideLength": _num(x.get("avgStrideLength")),
        "avgVerticalRatio": _num(x.get("avgVerticalRatio")),
        "startLatitude": lat if gps_ok else None, "startLongitude": lng if gps_ok else None,
        "hasPolyline": bool(x.get("hasPolyline")) or gps_ok,
        "poolLength": _num(x.get("poolLength")),
    }


def _import_activities(text: str) -> int:
    n = 0
    with db.session() as c:
        for x in _rows(text, "summarizedActivitiesExport") or _rows(text):
            a = _export_activity(x)
            if a:
                garmin.upsert_activity(c, a)
                n += 1
    return n


def _import_uds(text: str) -> int:
    n = 0
    with db.session() as c:
        for d in _rows(text):
            day = _day(d.get("calendarDate"))
            if not day:
                continue
            g, lt = _when(d.get("wellnessStartTimeGmt")), _when(d.get("wellnessStartTimeLocal"))
            if g and lt and abs((lt - g).total_seconds()) <= 14 * 3600:
                TZ[day] = timedelta(seconds=round((lt - g).total_seconds() / 900) * 900)
            stress = {s.get("type"): s for s in ((d.get("allDayStress") or {}).get("aggregatorList") or []) if isinstance(s, dict)}
            avg_stress = _num((stress.get("TOTAL") or {}).get("averageStressLevel"))
            bb = d.get("bodyBattery") or {}
            bstat = {s.get("bodyBatteryStatType"): _num(s.get("statsValue")) for s in (bb.get("bodyBatteryStatList") or []) if isinstance(s, dict)}
            garmin.store_summary(c, {
                "calendarDate": day,
                "heartRate": {"restingValue": _num(d.get("restingHeartRate")) or _num(d.get("currentDayRestingHeartRate")),
                              "minValue": _num(d.get("minHeartRate")), "maxValue": _num(d.get("maxHeartRate"))},
                "stress": {"avgLevel": avg_stress if avg_stress is not None and avg_stress >= 0 else None},
                "bodyBattery": {"maxValue": bstat.get("HIGHEST"), "minValue": bstat.get("LOWEST"),
                                "chargedValue": _num(bb.get("chargedValue")), "drainedValue": _num(bb.get("drainedValue"))},
                "movement": {"steps": {"value": _num(d.get("totalSteps"))}},
            })
            n += 1
    return n


def _import_sleep(text: str) -> int:
    n = 0
    epoch_ms = lambda t: (t - datetime(1970, 1, 1)).total_seconds() * 1000
    with db.session() as c:
        for s in _rows(text):
            day = _day(s.get("calendarDate"))
            stages = [_num(s.get(k)) for k in ("deepSleepSeconds", "lightSleepSeconds", "remSleepSeconds")]
            total = _num(s.get("sleepTimeSeconds")) or (sum(v for v in stages if v) or None)
            if not day or not total:
                continue  # unconfirmed night: no stages
            a, b = _when(s.get("sleepStartTimestampGMT")), _when(s.get("sleepEndTimestampGMT"))
            scores = s.get("sleepScores") or {}
            score = _num(scores.get("overallScore")) or _num((scores.get("overall") or {}).get("value") if isinstance(scores.get("overall"), dict) else None)
            garmin.store_sleep(c, {
                "calendarDate": day,
                "sleepTimeSeconds": total,
                "deepSleepSeconds": stages[0], "lightSleepSeconds": stages[1], "remSleepSeconds": stages[2],
                "awakeSleepSeconds": _num(s.get("awakeSleepSeconds")), "awakeCount": _num(s.get("awakeCount")),
                "sleepScores": {"overall": {"value": score or None}},
                "avgSleepStress": _num(s.get("avgSleepStress")),
                "averageRespirationValue": _num(s.get("averageRespiration")),
                "avgHeartRate": _num((s.get("spo2SleepSummary") or {}).get("averageHR")),
                "averageSpO2Value": _num((s.get("spo2SleepSummary") or {}).get("averageSPO2")),
                "sleepStartTimestampLocal": epoch_ms(a + _offset(day, a)) if a else None,
                "sleepEndTimestampLocal": epoch_ms(b + _offset(day, b)) if b else None,
            })
            n += 1
    return n


def _import_health(text: str) -> int:
    """Overnight HRV (and friends) from healthStatusData, late-2026 exports."""
    n = 0
    with db.session() as c:
        for d in _rows(text):
            day = _day(d.get("calendarDate"))
            m = {x.get("type"): x for x in d.get("metrics") or [] if isinstance(x, dict)}
            hrv = m.get("HRV") or {}
            if day and _num(hrv.get("value")):
                garmin.store_hrv(c, {"calendarDate": day, "lastNightAvg": _num(hrv.get("value")),
                                     "baseline": {"balancedLow": _num(hrv.get("baselineLowerLimit")),
                                                  "balancedUpper": _num(hrv.get("baselineUpperLimit"))},
                                     "status": hrv.get("status")})
                n += 1
    return n


def import_hrv_status(payload_json: str) -> int:
    """HRV status summaries decoded from the export's HRV_STATUS FIT files:
    [{"date", "last_night_average", "weekly_average", "baseline_balanced_lower", ...}]."""
    n = 0
    with db.session() as c:
        for h in json.loads(payload_json):
            if h.get("date") and _num(h.get("last_night_average")):
                garmin.store_hrv(c, {"calendarDate": h["date"], "lastNightAvg": h["last_night_average"],
                                     "lastNight5MinHigh": h.get("last_night5_min_high"), "weeklyAvg": h.get("weekly_average"),
                                     "baseline": {"balancedLow": h.get("baseline_balanced_lower"),
                                                  "balancedUpper": h.get("baseline_balanced_upper")},
                                     "status": str(h.get("status") or "").upper() or None})
                n += 1
    return n


EXPORT_KINDS = {"activities": _import_activities, "uds": _import_uds, "sleep": _import_sleep, "health": _import_health}


def import_export_json(kind: str, text: str) -> int:
    """One JSON file of a Garmin account export; returns the number of rows read."""
    try:
        return EXPORT_KINDS[kind](text)
    except (ValueError, TypeError, KeyError, AttributeError) as e:  # one odd file must not stop the import
        db.log("import", f"{kind}: {type(e).__name__}: {e}", "warning")
        return 0


def wellness_days() -> list[str]:
    """Days that already have an overnight HRV (HRV_STATUS files are then redundant)."""
    with db.session() as c:
        return [r[0] for r in c.execute("SELECT date FROM daily_wellness WHERE hrv_overnight IS NOT NULL")]


def known_starts() -> dict[str, list]:
    """Start time (UTC, ISO) and date of every activity, so that the JS side can skip
    FIT files outside the analysed window before the costly part."""
    with db.session() as c:
        return {"activities": [[r["start_utc"], r["date"], r["fit_status"]] for r in
                               c.execute("SELECT start_utc, date, fit_status FROM activities WHERE is_parent=0")]}


# --------------------------------------------------------------------------- after the import

def _calibrate_hr() -> None:
    """No Garmin zones here: resting HR from the nights (30-night median), max HR from the
    sessions (second highest, so one optical-sensor spike can't set it), zones from it."""
    with db.session() as c:
        if not db.get_settings(c).get("auto_hr"):
            return
        rest = sorted(r[0] for r in c.execute("SELECT resting_hr FROM daily_wellness WHERE resting_hr > 25 ORDER BY date DESC LIMIT 30"))
        if len(rest) >= 7:
            db.set_setting(c, "hr_rest", rest[len(rest) // 2])
        maxes = sorted(r[0] for r in c.execute("SELECT max_hr FROM activities WHERE max_hr BETWEEN 120 AND 225"))
        if len(maxes) >= 5:
            hr_max = int(maxes[-2])
            db.set_setting(c, "hr_max", hr_max)
            db.set_setting(c, "lthr", round(hr_max * 0.9))
            db.set_setting(c, "hr_zones", [round(hr_max * f) for f in (0.6, 0.7, 0.8, 0.9)])


def finish() -> dict:
    """Same post-processing as a Garmin sync; returns what the database now holds."""
    _calibrate_hr()
    garmin.refresh_race_flags()
    load_model.recompute_all(force=True)
    intervals.refresh_index()   # first: drifts and the engine fit leave interval sessions out
    profile.backfill()
    for fn in (predict.report, card.card):  # warm the slow reports now, pages open instantly
        try:
            fn()
        except Exception as e:  # never fail the import for a report
            db.log("import", f"{fn.__module__}: {type(e).__name__}: {e}", "warning")
    return summary()


def summary() -> dict:
    with db.session() as c:
        a = c.execute("SELECT COUNT(*) n, SUM(fit_status=1) f, MIN(date) first, MAX(date) last FROM activities WHERE is_parent=0").fetchone()
        w = c.execute("SELECT COUNT(*) n, MIN(date) first, MAX(date) last FROM daily_wellness WHERE sleep_seconds IS NOT NULL").fetchone()
        h = c.execute("SELECT COUNT(*) FROM daily_wellness WHERE hrv_overnight IS NOT NULL OR resting_hr IS NOT NULL").fetchone()[0]
    return {"activities": a["n"], "with_fit": a["f"] or 0, "first": a["first"], "last": a["last"],
            "nights": w["n"], "nights_first": w["first"], "nights_last": w["last"], "recovery_days": h}


def checkpoint() -> str:
    """Fold the write-ahead log into the database file, which the browser then stores."""
    with sqlite3.connect(config.DB_PATH) as c:
        c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    return str(config.DB_PATH)


# --------------------------------------------------------------------------- API

def _compile(path: str) -> re.Pattern:
    rx = re.sub(r"\{(\w+):path\}", r"(?P<\1>.+)", path)
    rx = re.sub(r"\{(\w+)\}", r"(?P<\1>[^/]+)", rx)
    return re.compile(rx)


ROUTES = [(m, _compile(p), fn) for m, p, fn in server.app.routes]


def _convert(value: str, ann: Any) -> Any:
    ann = str(ann)
    if "int" in ann and "str" not in ann:
        return int(value)
    if "float" in ann:
        return float(value)
    if "bool" in ann:
        return value.lower() in ("1", "true", "yes", "on")
    return value


def api(method: str, url: str, body_json: str = "") -> str:
    """Answer one frontend request; returns {"status", "body"} as JSON text."""
    u = urlsplit(url)
    if u.path == "/api/status":
        return json.dumps({"status": 200, "body": {"demo": False, "mine": True, "data": summary()}})
    for m, rx, fn in ROUTES:
        hit = rx.fullmatch(u.path)
        if m != method or not hit:
            continue
        sig = inspect.signature(fn)
        given = {**dict(parse_qsl(u.query)), **hit.groupdict()}
        kwargs = {}
        try:
            for name, prm in sig.parameters.items():
                if "dict" in str(prm.annotation):
                    kwargs[name] = json.loads(body_json or "{}")
                elif name in given:
                    kwargs[name] = _convert(given[name], prm.annotation)
                elif prm.default is inspect.Parameter.empty:
                    return json.dumps({"status": 422, "body": {"detail": f"missing {name}"}})
            res = fn(**kwargs)
        except server.HTTPException as e:
            return json.dumps({"status": e.status_code, "body": {"detail": e.detail or "Not found"}})
        except ValueError as e:
            return json.dumps({"status": 422, "body": {"detail": str(e)}})
        return json.dumps({"status": 200, "body": server.clean(res)}, default=str)
    return json.dumps({"status": 404, "body": {"detail": "Not found"}})


def today() -> str:
    return date.today().isoformat()


def call(name: str, *args: Any) -> str:
    """Entry point for the JS worker: run one of the functions above, answer in JSON."""
    return json.dumps(globals()[name](*args), default=str)
