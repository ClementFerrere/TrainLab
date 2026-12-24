"""The public site's in-browser edition (backend/browser.py), run here under CPython with
the same stubs as in Pyodide: a FIT file's messages (as the JS SDK hands them over) and
a Garmin account export (its units: ms, cm, cm/ms, epoch ms) are imported into a scratch
database, analysed, and every page of the public edition gets an answer.

    .venv\\Scripts\\python tests\\test_browser_import.py
"""
from __future__ import annotations

import json
import math
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ.pop("SPORT_DEMO", None)
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend import browser_stubs  # noqa: E402

browser_stubs.install()
from backend import config  # noqa: E402

TMP = Path(tempfile.mkdtemp(prefix="trainlab-browser-"))
config.DB_PATH = TMP / "sport.db"   # never the athlete's own database
from backend import browser, db  # noqa: E402

assert db.DB_PATH == config.DB_PATH
NOW = datetime.now(timezone.utc).replace(microsecond=0)
ms = lambda d: d.timestamp() * 1000


def fit_payload(start: datetime, minutes: int = 50) -> str:
    """A steady run, as mine_worker.js sends it: snake_case, dates in epoch ms."""
    recs = []
    for i in range(minutes * 60):
        v = 3.2 + 0.2 * math.sin(i / 300)
        recs.append({"timestamp": ms(start + timedelta(seconds=i)), "distance": 3.2 * i, "enhanced_speed": v,
                     "heart_rate": 140 + int(10 * i / (minutes * 60)) if i != 100 else None, "cadence": 86, "fractional_cadence": 0.5,
                     "enhanced_altitude": 200 + 5 * math.sin(i / 200), "position_lat": int(45.0 / 180 * 2**31), "position_long": int(4.8 / 180 * 2**31)})
    recs = [{k: v for k, v in r.items() if v is not None} for r in recs]
    session = {"start_time": ms(start), "sport": "running", "sub_sport": "generic", "total_distance": 3.2 * minutes * 60,
               "total_timer_time": minutes * 60.0, "total_elapsed_time": minutes * 60.0, "avg_heart_rate": 145, "max_heart_rate": 158,
               "enhanced_avg_speed": 3.2, "avg_cadence": 86, "avg_fractional_cadence": 0.5, "total_ascent": 40,
               "total_training_effect": 2.8, "avg_step_length": 1110, "avg_stance_time": 250, "avg_vertical_oscillation": 92}
    lap = {"start_time": ms(start), "total_elapsed_time": minutes * 60.0, "total_timer_time": minutes * 60.0, "intensity": "active",
           "total_distance": 3.2 * minutes * 60, "avg_heart_rate": 145}
    act = {"timestamp": ms(start + timedelta(minutes=minutes)),
           "local_timestamp": (start + timedelta(minutes=minutes, hours=1) - datetime(1989, 12, 31, tzinfo=timezone.utc)).total_seconds()}
    return json.dumps({"messages": {"record_mesgs": recs, "session_mesgs": [session], "lap_mesgs": [lap], "activity_mesgs": [act],
                                    "140": [{"7": 50 * 65536 / 3.5}]}, "tz_offset_min": 60})


def export_files() -> dict[str, str]:
    days = [(NOW - timedelta(days=d)).replace(hour=0, minute=0, second=0) for d in range(60, 0, -1)]
    acts = [{"activityId": 9000 + i, "name": f"Export run {i}", "activityType": "running",
             "startTimeGmt": ms(d.replace(hour=7)), "startTimeLocal": ms(d.replace(hour=8)), "duration": 2_700_000.0,
             "movingDuration": 2_640_000.0, "elapsedDuration": 2_760_000.0, "distance": 900_000.0, "elevationGain": 4_500.0,
             "avgSpeed": 0.34, "maxSpeed": 0.45, "avgHr": 142, "maxHr": 171, "calories": 2_900.0}
            for i, d in enumerate(days) if i % 2 == 0]
    day = lambda d: d.date().isoformat()
    uds = [{"calendarDate": day(d), "restingHeartRate": 48 + i % 3, "totalSteps": 9000, "wellnessStartTimeGmt": f"{day(d)}T23:00:00.0",
            "wellnessStartTimeLocal": f"{day(d)}T00:00:00.0", "allDayStress": {"aggregatorList": [{"type": "TOTAL", "averageStressLevel": 28}]},
            "bodyBattery": {"bodyBatteryStatList": [{"bodyBatteryStatType": "HIGHEST", "statsValue": 80 + i % 10}]}} for i, d in enumerate(days)]
    sleep = [{"calendarDate": day(d), "sleepStartTimestampGMT": f"{day(d - timedelta(days=1))}T22:10:00.0",
              "sleepEndTimestampGMT": f"{day(d)}T05:40:00.0", "deepSleepSeconds": 5400, "lightSleepSeconds": 16000 + 60 * (i % 7),
              "remSleepSeconds": 5600, "awakeSleepSeconds": 900, "sleepScores": {"overallScore": 70 + i % 15}, "avgSleepStress": 15}
             for i, d in enumerate(days)] + [{"calendarDate": day(NOW), "sleepWindowConfirmationType": "UNCONFIRMED"}]
    health = [{"calendarDate": day(d), "metrics": [{"type": "HRV", "value": 60 + (i * 7) % 11}]} for i, d in enumerate(days)]
    return {"activities": json.dumps([{"summarizedActivitiesExport": acts}]), "uds": json.dumps(uds),
            "sleep": json.dumps(sleep), "health": json.dumps(health)}


def get(url: str):
    r = json.loads(browser.api("GET", url))
    assert r["status"] == 200, (url, r)
    return r["body"]


def main() -> None:
    browser.setup(json.dumps({"parts": {"morning": "Morning {sport}"}, "sports": {"run": "Run"}}))

    # a Garmin export: summaries, daily summaries, sleep, HRV
    counts = {k: browser.import_export_json(k, text) for k, text in export_files().items()}
    assert counts == {"activities": 30, "uds": 60, "sleep": 60, "health": 60}, counts
    a = get("/api/activities?limit=1")[0]
    assert abs(a["distance"] - 9000) < 1 and abs(a["moving_time"] - 2640) < 1, a          # cm -> m, ms -> s
    assert abs(a["avg_speed"] - 9000 / 2640) < 0.01 and a["start_local"].endswith("08:00:00"), a

    # a FIT file matching one of the export's sessions (same start) completes it with streams...
    known = next(x for x in get("/api/activities?limit=100") if x["name"] == "Export run 10")
    start = datetime.fromisoformat(known["start_utc"].replace("Z", "+00:00"))
    assert browser.import_fit(fit_payload(start))[0]["id"] == known["id"]
    # ...and a FIT file on its own becomes a new session, named and typed from its messages
    solo = browser.import_fit(fit_payload(NOW - timedelta(hours=5)))[0]
    detail = get(f"/api/activities/{solo['id']}")
    assert detail["activity"]["sport"] == "run" and detail["activity"]["name"] in ("Morning Run", "Run"), detail["activity"]
    assert detail["streams"]["heartrate"] and detail["laps"] and detail["activity"]["vo2max"] == 50.0

    summary = browser.finish()
    assert summary["activities"] == 31 and summary["with_fit"] == 2 and summary["nights"] == 60, summary
    s = db.get_settings()
    assert s["hr_max"] == 171 and s["hr_rest"] in (48, 49, 50), s                         # calibrated from the data

    # every page of the public edition answers
    ck = get("/api/cockpit")
    assert ck["form"]["ctl"] > 0 and ck["readiness"] is not None
    for url in ("/api/status", "/api/readiness?start=2026-01-01", "/api/load", "/api/performance", "/api/profile/card",
                "/api/profile/predictions", "/api/profile/curves", "/api/profile/engine", "/api/wellness", "/api/routes?limit=50",
                "/api/calendar?start=2020-01-01&end=2100-01-01", f"/api/activities/{solo['id']}/intervals",
                f"/api/activities/{solo['id']}/insights"):
        get(url)
    rc = get("/api/profile/card")
    assert rc["type"] and rc["overall"] and len(rc["axes"]) == 6, rc                         # a runner type from the imported data
    assert json.loads(browser.api("GET", "/api/activities/1"))["status"] == 404
    assert json.loads(browser.api("GET", "/api/nothing"))["status"] == 404
    nights = get("/api/wellness")
    assert nights[-1]["hrv_overnight"] and nights[-1]["resting_hr"] and nights[-1]["sleep_score"], nights[-1]
    assert Path(browser.checkpoint()).stat().st_size > 0
    print(f"OK — {summary['activities']} sessions, {summary['nights']} nights, form {ck['form']['tsb']:.1f}, type {rc['type']['key']} {rc['overall']}, "
          f"readiness {ck['readiness'].get('score')}")


if __name__ == "__main__":
    main()
