// Public site, sample athlete: there is no server, the API is answered from snapshots
// of the demo database taken when the site was built (scripts/build_site.py). Every
// date is moved forward by the days elapsed since then, so the sample athlete's
// "today" is always today.
import { t } from "../i18n.js";

const ROOT = new URL(`${window.TRAINLAB_SITE?.assets || ""}demo/`, document.baseURI);
const files = new Map();
let ready = null;
let shiftDays = 0;

const DATE = /^(\d{4})-(\d{2})-(\d{2})(?=$|[T ])/;
function shiftStr(s) {
  const m = DATE.exec(s);
  if (!m || !shiftDays) return s;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + shiftDays)).toISOString().slice(0, 10) + s.slice(10);
}
function shift(v) {
  if (typeof v === "string") return shiftStr(v);
  if (Array.isArray(v)) return v.map(shift);
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[shiftStr(k)] = shift(x);
    return o;
  }
  return v;
}

function mondayOf(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

async function fetchJson(name) {
  const r = await fetch(new URL(name, ROOT));
  if (!r.ok) throw Object.assign(new Error(`${r.status}`), { status: r.status });
  return r.json();
}

function init() {
  ready ||= fetchJson("manifest.json").then((m) => {
    const now = new Date();
    shiftDays = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.parse(`${m.today}T00:00:00Z`)) / 864e5);
    return m;
  });
  return ready;
}

function file(name) {
  if (!files.has(name)) {
    const p = fetchJson(name).then(shift);
    p.catch(() => files.delete(name));
    files.set(name, p);
  }
  return files.get(name).then((v) => structuredClone(v));  // pages may sort or annotate what they get
}

const inRange = (d, q) => (!q.get("start") || d >= q.get("start")) && (!q.get("end") || d <= q.get("end"));

function notInDemo() {
  return Object.assign(new Error(t("This sample session is not part of the demo: sessions of the last four months and races can be opened.")),
    { friendly: true, title: t("Not in the demo") });
}

export async function demoApi(method, url) {
  await init();
  if (method !== "GET") return { ok: true };  // nothing is saved for the sample athlete
  const u = new URL(url, location.origin);
  const q = u.searchParams;
  const limit = Number(q.get("limit") || 1000), offset = Number(q.get("offset") || 0);
  switch (u.pathname) {
    case "/api/status": return { demo: true };
    case "/api/cockpit": {
      const c = await file("cockpit.json");
      c.week_start = mondayOf(c.today);
      return c;
    }
    case "/api/readiness": {
      const r = await file("readiness.json");
      r.days = r.days.filter((x) => inRange(x.date, q));
      return r;
    }
    case "/api/load": return (await file("load.json")).filter((x) => inRange(x.date, q));
    case "/api/wellness": return (await file("wellness.json")).filter((x) => inRange(x.date, q));
    case "/api/performance": return file("performance.json");
    case "/api/profile/matrix": return file("profile_matrix.json");
    case "/api/profile/predictions": return file("profile_predictions.json");
    case "/api/profile/curves": return file("profile_curves.json");
    case "/api/profile/engine": return file("profile_engine.json");
    case "/api/activities": {
      const words = (q.get("q") || "").toLowerCase();
      return (await file("activities.json"))
        .filter((a) => inRange(a.date, q) && (!q.get("sport") || a.sport === q.get("sport"))
          && (!words || [a.name, a.description, a.location_name].some((s) => (s || "").toLowerCase().includes(words))))
        .slice(offset, offset + limit);
    }
    case "/api/calendar":
      return (await file("activities.json")).filter((a) => inRange(a.date, q)).reverse()
        .map(({ id, date, sport, name, distance, moving_time, is_race, start_utc, start_local, load }) =>
          ({ id, date, sport, name, distance, moving_time, is_race, start_utc, start_local, load }));
    case "/api/routes":
      return (await file("routes.json")).filter((r) => !q.get("sport") || r.sport === q.get("sport")).slice(0, limit);
    default: {
      const m = u.pathname.match(/^\/api\/activities\/(\d+)(?:\/(intervals|insights))?$/);
      if (!m) throw new Error(`404 ${u.pathname}`);
      let one;
      try { one = await file(`act/${m[1]}.json`); } catch (e) { if (e.status === 404) throw notInDemo(); throw e; }
      return one[m[2] || "detail"];
    }
  }
}
