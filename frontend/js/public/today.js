// Public edition — Today. One readiness verdict built from two independent views:
//   Body = last night's signals (HRV, resting HR, sleep) vs your own 28-day normal,
//   Legs = training form (fitness − fatigue, impulse-response model).
// Garmin gives one number, Strava a fitness chart; here you see both sides and why.
import { api } from "../api.js";
import { t, tn } from "../i18n.js";
import { T, sport, sportIcon, ttRow, ttTitle } from "../theme.js";
import { card, chart, stat, status, empty, routeSvg, acwrState } from "../ui.js";
import { drawHeat } from "../pages/cockpit.js";
import { riskCard, drawRiskTrend, runsUrl, longRunCheck, longState, pctOver } from "./load.js";
import * as f from "../fmt.js";

// quadrant thresholds: body score (50 = your normal) and form (TSB)
const BODY_OK = 45, LEGS_OK = -10;
const X_MIN = -40, X_MAX = 25;          // form axis of the map
const CTL_DAYS = 42, ATL_DAYS = 7;      // same time constants as the load model

export async function render(view, { setActions }) {
  const start = f.isoDate(f.addDays(f.today(), -14));
  const yearAgo = f.isoDate(f.addDays(f.today(), -365));
  const [d, rd, year, acts] = await Promise.all([
    api.get("/api/cockpit"),
    api.get(`/api/readiness?start=${start}`).catch(() => null),
    api.get(`/api/load?start=${yearAgo}`, { ttl: 30000 }).catch(() => []),
    api.get(runsUrl(), { ttl: 30000 }).catch(() => []),
  ]);
  const long = longRunCheck(acts);
  if (!d.pmc && !d.nights?.length) {
    view.innerHTML = card({ body: empty(t("No data yet"), t("Your analysis appears here as soon as your sessions are imported.")) });
    return;
  }
  setActions(`<span class="chip">${f.dateLong(d.today)}</span>`);

  view.innerHTML = `
    <div class="grid">
      <div class="span-12">${todayCard(d, rd, long)}</div>
      <div class="span-12">${riskCard(year, { wide: true, long })}</div>
      <div class="span-7">${weekCard(d)}</div>
      <div class="span-5">${lastCard(d)}</div>
      <div class="span-8">${fitnessCard(d, year)}</div>
      <div class="span-4">${nightCard(d)}</div>
      <div class="span-12">${yearCard(d)}</div>
    </div>`;

  drawFitness(d.pmc || []);
  drawRiskTrend(year);
  drawHeat(fullYear(d.heat || [], d.today));
  // on a phone the year scrolls sideways: start on the most recent weeks
  const wrap = document.getElementById("pt-heatwrap");
  wrap.scrollLeft = wrap.scrollWidth;
}

// a short history (a few imported files) still fills a whole year: empty days before it
function fullYear(heat, today) {
  const byDate = new Map(heat.map((r) => [r.date, r]));
  const end = f.parseDate(today);
  return Array.from({ length: 371 }, (_, i) => {
    const day = f.isoDate(f.addDays(end, i - 370));
    return byDate.get(day) || { date: day, load: 0, run_km: 0 };
  });
}

// ---------------------------------------------------------------- readiness verdict
const mean = (a) => { const v = a.filter(f.isNum); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };

function bodyWord(score) {
  if (!f.isNum(score)) return ["neutral", "—"];
  if (score >= 65) return ["good", t("recovered")];
  if (score >= BODY_OK) return ["good", t("normal")];
  if (score >= 30) return ["warning", t("below normal")];
  return ["serious", t("well below normal")];
}
function legsWord(tsb) {
  if (!f.isNum(tsb)) return ["neutral", "—"];
  if (tsb > 15) return ["warning", t("very fresh")];
  if (tsb > 5) return ["good", t("fresh")];
  if (tsb >= LEGS_OK) return ["good", t("balanced")];
  if (tsb >= -30) return ["serious", t("loaded")];
  return ["critical", t("overloaded")];
}

function verdict(score, tsb) {
  const hasBody = f.isNum(score);
  const bodyOk = !hasBody || score >= BODY_OK, legsOk = tsb >= LEGS_OK;
  if (bodyOk && legsOk) {
    return hasBody && score >= 65 && tsb > 5
      ? { cls: "go", level: "good", title: t("Green light"), text: t("Your body has recovered and your legs are fresh: a good day for a hard session or a race.") }
      : { cls: "go", level: "good", title: t("Good to go"), text: hasBody
        ? t("Nothing in your night or your training says slow down: train as planned.")
        : t("Your legs are not carrying much fatigue: train as planned.") };
  }
  if (bodyOk && !legsOk) {
    return tsb < -30
      ? { cls: "absorb", level: "serious", title: t("Heavy block"), text: t("Your body still copes, but your recent load is far above your usual: plan easier days soon.") }
      : { cls: "absorb", level: "good", title: t("Absorbing the work"), text: t("Your legs carry recent training, but your body is coping well: keep going, it's how fitness is built.") };
  }
  if (!bodyOk && legsOk) {
    return { cls: "easy", level: "warning", title: t("Body says easy"), text: t("Your legs are fresh, but your night signals are below your normal (stress, short night, a bug coming?): keep it easy today.") };
  }
  return { cls: "rest", level: "serious", title: t("Recovery day"), text: t("Heavy recent training and below-normal night signals: rest, or a very easy session.") };
}

function todayCard(d, rd, long) {
  const r = d.readiness || {};
  const form = d.form || {};
  const tsb = f.isNum(form.tsb) ? form.tsb : 0;
  const score = f.isNum(r.score) ? r.score : null;
  const v = verdict(score, tsb);
  const [bLvl, bWord] = bodyWord(score);
  const [lLvl, lWord] = legsWord(tsb);
  const trail = trailPoints(d, rd);
  return card({
    cls: `glow pt-today pt-${v.cls}`,
    body: `
      <div class="pt-grid">
        <div class="pt-verdict">
          <div class="eyebrow">${t("Today's readiness")}</div>
          <div class="pt-title">${v.title}</div>
          <p class="pt-text">${v.text}</p>
          <div class="pt-meters">
            ${meter(t("Body"), score == null ? "–" : `${f.num(score)}<small>/100</small>`, bLvl, bWord, score == null ? null : score, t("night signals vs your normal"))}
            ${meter(t("Legs"), `${f.signed(Math.round(tsb)) || "0"}`, lLvl, lWord, ((Math.max(X_MIN, Math.min(X_MAX, tsb)) - X_MIN) / (X_MAX - X_MIN)) * 100, t("form = fitness − fatigue"))}
          </div>
        </div>
        <div class="pt-map">${mapSvg(trail, score != null)}</div>
        <div class="pt-why">
          <div class="eyebrow">${t("Why")}</div>
          ${drivers(d, r, form, long)}
        </div>
      </div>`,
  });
}

function meter(label, value, lvl, word, pos, hint) {
  return `<div class="pt-meter">
    <div class="pt-mhead"><span>${label}</span><b class="num">${value}</b></div>
    <div class="pt-mbar">${pos == null ? "" : `<i style="left:${Math.max(0, Math.min(100, pos))}%"></i>`}</div>
    <div class="pt-mfoot">${status(lvl, word)}<span class="muted">${hint}</span></div>
  </div>`;
}

// last 7 days on the map: body score of each morning × form of that day
function trailPoints(d, rd) {
  const tsbBy = new Map((d.pmc || []).map((p) => [p.date, p.tsb]));
  const scoreBy = new Map((rd?.days || []).filter((x) => f.isNum(x.score)).map((x) => [x.date, x.score]));
  const out = [];
  for (let k = 6; k >= 0; k--) {
    const iso = f.isoDate(f.addDays(f.parseDate(d.today), -k));
    const tsb = tsbBy.get(iso);
    if (!f.isNum(tsb)) continue;
    out.push({ date: iso, x: tsb, y: scoreBy.has(iso) ? scoreBy.get(iso) : null });
  }
  // today's body score is the latest synced night
  const last = out[out.length - 1];
  if (last && last.y == null && f.isNum(d.readiness?.score)) last.y = d.readiness.score;
  return out;
}

function mapSvg(trail, hasBody) {
  const W = 300, H = 300, P = 30;
  const sx = (v) => P + ((Math.max(X_MIN, Math.min(X_MAX, v)) - X_MIN) / (X_MAX - X_MIN)) * (W - 2 * P);
  const sy = (v) => H - P - (Math.max(0, Math.min(100, v)) / 100) * (H - 2 * P);
  const x0 = sx(LEGS_OK), y0 = sy(BODY_OK);
  const pts = trail.map((p) => ({ ...p, y: hasBody ? p.y : 60 })).filter((p) => f.isNum(p.y));
  const path = pts.map((p, i) => `${i ? "L" : "M"}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join("");
  const dots = pts.map((p, i) => {
    const isToday = i === pts.length - 1;
    const tip = `<b>${f.dateDay(p.date)}</b><br>${t("Body {b} · Legs {l}", { b: hasBody ? f.num(p.y) : "–", l: f.signed(Math.round(p.x)) || "0" })}`;
    return isToday
      ? `<circle class="pt-now-halo" cx="${sx(p.x)}" cy="${sy(p.y)}" r="15"/><circle class="pt-now" cx="${sx(p.x)}" cy="${sy(p.y)}" r="7.5" data-tip="${f.esc(tip)}"/>`
      : `<circle class="pt-past" cx="${sx(p.x)}" cy="${sy(p.y)}" r="${3 + i * 0.35}" style="opacity:${0.25 + (i / Math.max(1, pts.length - 1)) * 0.6}" data-tip="${f.esc(tip)}"/>`;
  }).join("");
  const q = (x, y, w, h, cls, label, ax, ay, anchor) => `<rect class="pt-q ${cls}" x="${x}" y="${y}" width="${w}" height="${h}"/>
    <text class="pt-qlabel" x="${ax}" y="${ay}" text-anchor="${anchor}">${label}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${f.esc(t("Readiness map: body signals against training form, last 7 days"))}">
    ${q(x0, P, W - P - x0, y0 - P, "go", t("Green light"), W - P - 8, P + 16, "end")}
    ${q(P, P, x0 - P, y0 - P, "absorb", t("Absorbing"), P + 8, P + 16, "start")}
    ${q(x0, y0, W - P - x0, H - P - y0, "easy", t("Body says easy"), W - P - 8, H - P - 8, "end")}
    ${q(P, y0, x0 - P, H - P - y0, "rest", t("Recover"), P + 8, H - P - 8, "start")}
    <line class="pt-axis" x1="${x0}" y1="${P}" x2="${x0}" y2="${H - P}"/>
    <line class="pt-axis" x1="${P}" y1="${y0}" x2="${W - P}" y2="${y0}"/>
    <text class="pt-alabel" x="${P}" y="${H - 9}">${t("tired legs")}</text>
    <text class="pt-alabel" x="${W - P}" y="${H - 9}" text-anchor="end">${t("fresh legs")}</text>
    <g transform="translate(15 ${H / 2}) rotate(-90)">${hasBody
      ? `<text class="pt-alabel" x="${-(H / 2 - P)}" y="0">${t("body under-recovered")}</text><text class="pt-alabel" x="${H / 2 - P}" y="0" text-anchor="end">${t("body recovered")}</text>`
      : `<text class="pt-alabel" x="0" y="0" text-anchor="middle">${t("no sleep data")}</text>`}</g>
    <path class="pt-trail" d="${path}"/>
    ${dots}
  </svg>
  <div class="pt-maplegend muted">${t("Big dot = today · small dots = the previous days")}</div>`;
}

function drivers(d, r, form, long) {
  const nights = [...(d.nights || [])].filter((n) => n.sleep_seconds || f.isNum(n.hrv_overnight));
  const last = nights[0] || {};
  const prev = nights.slice(1, 29);
  const z = Object.fromEntries((r.contrib || []).map((c) => [c.key, c.z]));
  const lvlOf = (zz) => (!f.isNum(zz) ? "neutral" : zz >= 0.4 ? "good" : zz <= -1 ? "serious" : zz <= -0.4 ? "warning" : "neutral");
  const rows = [];
  if (f.isNum(last.hrv_overnight)) {
    const ref = mean(prev.map((n) => n.hrv_overnight));
    const pct = ref ? (last.hrv_overnight / ref - 1) * 100 : null;
    rows.push([lvlOf(z.hrv_overnight), t("Heart rate variability"), `${f.num(last.hrv_overnight)} ms`,
      pct == null ? "" : t("{pct} % vs your normal", { pct: f.signed(pct) }), t("Higher than usual = your nervous system has recovered.")]);
  }
  if (f.isNum(last.resting_hr)) {
    const ref = mean(prev.map((n) => n.resting_hr));
    const dl = ref ? last.resting_hr - ref : null;
    rows.push([lvlOf(z.resting_hr), t("Resting heart rate"), `${f.num(last.resting_hr)} bpm`,
      dl == null ? "" : t("{d} bpm vs your normal", { d: f.signed(dl, 1) }), t("Lower than usual = recovered; a few beats higher often comes with fatigue or a cold.")]);
  }
  if (last.sleep_seconds) {
    const ref = mean(prev.map((n) => n.sleep_seconds));
    const dm = ref ? (last.sleep_seconds - ref) / 60 : null;
    rows.push([lvlOf(z.sleep_score), t("Sleep"), f.hm(last.sleep_seconds),
      [last.sleep_score ? t("score {n}", { n: last.sleep_score }) : "", dm == null ? "" : t("{d} min vs your average", { d: f.signed(dm) })].filter(Boolean).join(" · "),
      t("Garmin sleep score and duration, compared with your last 4 weeks.")]);
  }
  const [lLvl, lWord] = legsWord(form.tsb);
  rows.push([lLvl === "good" ? "good" : lLvl === "warning" ? "neutral" : lLvl, t("Training form"), f.signed(Math.round(form.tsb ?? 0)) || "0",
    t("{state} · fitness {ctl}, fatigue {atl}", { state: lWord, ctl: f.num(form.ctl), atl: f.num(form.atl) }),
    t("Form = fitness (6-week load) − fatigue (1-week load). Negative = you are carrying recent training.")]);
  const [aLvl, aWord] = acwrState(form.acwr);
  if (f.isNum(form.acwr)) {
    rows.push([aLvl === "warning" ? "neutral" : aLvl, t("Injury risk"), f.num(form.acwr, 2),
      t("{state} · last 7 days vs last 4 weeks", { state: aWord.toLowerCase() }), t("Load of the last 7 days ÷ your usual weekly load. Between 0.8 and 1.3 is the sweet spot.")]);
  }
  if (long?.last && f.isNum(long.last.ratio)) {
    const [gLvl, gWord] = longState(long.last.cat);
    rows.push([gLvl, t("Last run vs your longest"), pctOver(long.last.ratio),
      long.cap ? t("{state} · next run up to {km} km", { state: gWord, km: f.num(long.cap, 1) }) : gWord,
      t("Your last run vs the longest of the 30 days before it. More than +10 % is a spike (Frandsen et al., 2025).")]);
  }
  return `<div class="pt-rows">${rows.map(([lvl, label, value, cmp, tip]) => `
    <div class="pt-row" data-tip="${f.esc(tip)}">
      <span class="pt-dot ${lvl}"></span>
      <span class="pt-rlabel">${label}</span>
      <b class="pt-rval num">${value}</b>
      <span class="pt-rcmp muted">${cmp}</span>
    </div>`).join("")}</div>
    ${r.date ? `<div class="pt-note muted">${t("Night signals of {date}, compared with your previous 28 nights.", { date: f.dateShort(r.date) })}</div>` : ""}`;
}

// ---------------------------------------------------------------- this week
function weekCard(d) {
  const ws = f.parseDate(d.week_start);
  const days = Array.from({ length: 7 }, (_, i) => f.addDays(ws, i));
  const acts = d.week || [];
  const cur = acts.filter((a) => a.date >= d.week_start);
  const todayIso = d.today;
  const dow = (f.parseDate(todayIso).getDay() + 6) % 7;
  const prev = [1, 2, 3, 4].flatMap((k) => {
    const s = f.isoDate(f.addDays(ws, -7 * k)), e = f.isoDate(f.addDays(ws, -7 * k + dow));
    return acts.filter((a) => a.date >= s && a.date <= e);
  });
  const sum = (arr, fn) => arr.reduce((s, a) => s + (fn(a) || 0), 0);
  const hours = (arr) => sum(arr, (a) => a.moving_time) / 3600;
  const runKm = (arr) => sum(arr.filter((a) => a.sport === "run"), (a) => a.distance) / 1000;
  const usual = hours(prev) / 4;
  const pct = usual > 0 ? (hours(cur) / usual) * 100 : null;
  const cols = days.map((day) => {
    const iso = f.isoDate(day);
    const list = cur.filter((a) => a.date === iso);
    const pills = list.map((a) => {
      const sp = sport(a.sport);
      const main = a.distance > 0 ? `${f.km(a.distance)} km` : f.hm(a.moving_time);
      return `<a class="pill" href="#/activity/${a.id}" style="--c:${sp.color}" data-tip="${f.esc(`<b>${main}</b> · ${f.hm(a.moving_time)}<br>${f.esc(a.name || sp.label)}`)}">
        <span class="pill-ic">${sportIcon(a.sport, 14)}</span><span class="pill-t">${main}</span></a>`;
    }).join("");
    return `<div class="wday ${iso === todayIso ? "today" : ""} ${iso > todayIso ? "future" : ""}">
      <div class="wday-h">${f.WEEKDAYS[(day.getDay() + 6) % 7]} <b>${day.getDate()}</b></div>
      <div class="wday-b">${pills || `<span class="rest">${iso > todayIso ? "" : t("rest")}</span>`}</div></div>`;
  }).join("");
  const pctBar = pct == null ? "" : `
    <div class="pt-usual">
      <div class="pt-ubar"><i style="width:${Math.min(100, pct / 1.5)}%"></i><b style="left:${100 / 1.5}%"></b></div>
      <span>${t("<b>{pct} %</b> of a usual week at this point", { pct: f.num(pct) })}</span>
    </div>`;
  return card({
    title: t("This week"),
    sub: t("{start} to {end}", { start: f.dateShort(d.week_start), end: f.dateShort(f.isoDate(days[6])) }),
    actions: `<a class="btn" href="#/journal">${t("Training log")}</a>`,
    body: `<div class="week-strip">${cols}</div>
      <div class="pt-wtotals">
        <span><b class="num">${f.num(cur.length)}</b> ${tn(cur.length, "session", "sessions")}</span>
        <span><b class="num">${f.hm(hours(cur) * 3600)}</b> ${t("of training")}</span>
        ${runKm(cur) > 0 ? `<span><b class="num">${f.num(runKm(cur), 1)}</b> ${t("km run")}</span>` : ""}
      </div>
      ${pctBar}`,
  });
}

// ---------------------------------------------------------------- last night
function nightCard(d) {
  const nights = (d.nights || []).filter((x) => x.sleep_seconds);
  const n = nights[0];
  if (!n) return card({ title: t("Last night"), body: empty(t("No night yet"), t("Sleep data comes with a watch that tracks your nights.")) });
  const prev = nights.slice(1, 29);
  const tot = n.sleep_seconds + (n.awake_seconds || 0);
  const seg = (v, c, tip) => (v ? `<span style="width:${(v / tot) * 100}%;background:${c}" data-tip="${f.esc(tip)}"></span>` : "");
  const scoreLvl = n.sleep_score >= 80 ? "good" : n.sleep_score >= 60 ? "warning" : "serious";
  const avg = mean(prev.map((x) => x.sleep_seconds));
  const cmp = (v, ref, unit, digits = 0) => (f.isNum(v) && f.isNum(ref) ? `<span class="muted">${t("{d} vs usual", { d: `${f.signed(v - ref, digits)}${unit}` })}</span>` : "");
  return card({
    title: t("Last night"),
    sub: `${f.dateShort(n.date)} · ${f.timeOf(n.sleep_start)} → ${f.timeOf(n.sleep_end)}`,
    actions: `<a class="btn" href="#/sleep">${t("Details")}</a>`,
    body: `
      <div class="hero-row"><div class="hero-num sm">${f.hm(n.sleep_seconds)}</div>${n.sleep_score ? status(scoreLvl, t("score {n}", { n: n.sleep_score })) : ""}</div>
      <div class="muted pt-ncmp">${avg ? t("Your usual night: {time}", { time: f.hm(avg) }) : ""}</div>
      <div class="stage-bar">${seg(n.deep_seconds, T.deep, t("<b>{time}</b> deep", { time: f.hm(n.deep_seconds) }))}${seg(n.light_seconds, T.light, t("<b>{time}</b> light", { time: f.hm(n.light_seconds) }))}${seg(n.rem_seconds, T.rem, t("<b>{time}</b> REM", { time: f.hm(n.rem_seconds) }))}${seg(n.awake_seconds, T.awake, t("<b>{time}</b> awake", { time: f.hm(n.awake_seconds) }))}</div>
      <div class="legend" style="margin:8px 0 14px"><span><i style="background:${T.deep}"></i>${t("Deep")} <b>${f.hm(n.deep_seconds)}</b></span><span><i style="background:${T.light}"></i>${t("Light")}</span><span><i style="background:${T.rem}"></i>${t("REM")} <b>${f.hm(n.rem_seconds)}</b></span><span><i style="background:${T.awake}"></i>${t("Awake")}</span></div>
      <dl class="kv">
        <dt>${t("Heart rate variability")}</dt><dd>${f.num(n.hrv_overnight)} ms ${cmp(n.hrv_overnight, mean(prev.map((x) => x.hrv_overnight)), " ms")}</dd>
        <dt>${t("Resting heart rate")}</dt><dd>${f.num(n.resting_hr)} bpm ${cmp(n.resting_hr, mean(prev.map((x) => x.resting_hr)), " bpm", 1)}</dd>
      </dl>`,
  });
}

// ---------------------------------------------------------------- fitness, with a "rest from today" projection
function project(pmc, days = 14) {
  const last = pmc[pmc.length - 1];
  if (!last) return [];
  const kc = Math.exp(-1 / CTL_DAYS), ka = Math.exp(-1 / ATL_DAYS);
  const out = [];
  let ctl = last.ctl, atl = last.atl;
  for (let k = 1; k <= days; k++) {
    const tsb = ctl - atl;  // form of a day = fitness − fatigue of the day before
    ctl *= kc; atl *= ka;
    out.push({ date: f.isoDate(f.addDays(f.parseDate(last.date), k)), ctl, atl, tsb });
  }
  return out;
}

function fitnessCard(d, year) {
  const fm = d.form || {};
  const peakRow = (year || []).reduce((b, r) => (f.isNum(r.ctl) && (!b || r.ctl > b.ctl) ? r : b), null);
  const pctPeak = peakRow && peakRow.ctl > 0 && f.isNum(fm.ctl) ? (fm.ctl / peakRow.ctl) * 100 : null;
  const proj = project(d.pmc || []);
  const fresh = (fm.tsb ?? 0) < 5 ? proj.findIndex((p) => p.tsb >= 5) : -1;
  const lost = proj.length >= 7 && fm.ctl > 0 ? (1 - proj[6].ctl / fm.ctl) * 100 : null;
  const [lvl, word] = legsWord(fm.tsb);
  const note = (fm.tsb ?? 0) < 5
    ? (fresh >= 0 ? tn(fresh + 1, "If you rest from today, you'll be <b>fresh tomorrow</b> (dashed lines).", "If you rest from today, you'll be <b>fresh in {n} days</b> (dashed lines).") : t("Even two weeks of rest would not make you fresh: your fatigue is very high."))
    : t("You're already fresh. A full week of rest would cost about <b>{pct} %</b> of your fitness (dashed lines).", { pct: f.num(lost ?? 0) });
  return card({
    title: t("Fitness & fatigue"),
    sub: t("Last 4 months and the next 2 weeks if you rest"),
    actions: `<a class="btn" href="#/load">${t("Details")}</a>`,
    body: `
      <div class="stat-grid three">
        ${stat(t("Fitness"), f.num(fm.ctl), "", pctPeak == null ? "" : t("{pct} % of your 12-month peak", { pct: f.num(pctPeak) }))}
        ${stat(t("Fatigue"), f.num(fm.atl), "", t("last 7 days"))}
        ${stat(t("Form"), f.signed(Math.round(fm.tsb ?? 0)) || "0", "", status(lvl, word))}
      </div>
      <div class="chart" id="pt-pmc" style="height:300px"></div>
      <p class="pt-note">${note}</p>`,
  });
}

function drawFitness(pmc) {
  if (!pmc.length) return;
  const proj = project(pmc);
  const dates = [...pmc.map((r) => r.date), ...proj.map((r) => r.date)];
  const n = pmc.length;
  const pad = (arr) => [...arr, ...proj.map(() => null)];
  const tail = (key) => [...pmc.map((_, i) => (i === n - 1 ? pmc[i][key] : null)), ...proj.map((p) => p[key])];
  const FIT = t("Fitness"), FAT = t("Fatigue"), FORM = t("Form");
  const tsbAll = [...pmc.map((r) => r.tsb), ...proj.map((p) => p.tsb)];
  const zones = [[15, 80, T.warning, 0.12], [5, 15, T.good, 0.14], [-10, 5, T.good, 0.06], [-30, -10, T.serious, 0.12], [-120, -30, T.critical, 0.12]];
  // round bounds on a round step, so the form axis keeps three readable ticks
  const lo0 = Math.min(-30, ...tsbAll.filter(f.isNum)), hi0 = Math.max(20, ...tsbAll.filter(f.isNum));
  const step = Math.ceil((hi0 - lo0) / 3 / 10) * 10;
  const lo = Math.floor(lo0 / step) * step, hi = Math.ceil(hi0 / step) * step;
  chart("#pt-pmc", {
    animation: false,
    legend: { top: 0, left: 0, data: [{ name: FIT, icon: "rect" }, { name: FAT, icon: "rect" }, { name: FORM, icon: "rect" }], itemWidth: 14, itemHeight: 3 },
    grid: [{ left: 36, right: 12, top: 30, height: "50%" }, { left: 36, right: 12, top: "70%", bottom: 26 }],
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: {
      trigger: "axis",
      formatter: (ps) => {
        const i = ps[0].dataIndex;
        const r = i < n ? pmc[i] : proj[i - n];
        return ttTitle(`${f.dateDay(r.date)}${i >= n ? ` · ${t("if you rest")}` : ""}`) + ttRow(T.fitness, f.num(r.ctl), t("fitness"))
          + ttRow(T.fatigue, f.num(r.atl), t("fatigue")) + ttRow(T.text1, f.signed(Math.round(r.tsb)) || "0", t("form"));
      },
    },
    xAxis: [
      { type: "category", data: dates, gridIndex: 0, axisLabel: { show: false }, axisLine: { show: false } },
      { type: "category", data: dates, gridIndex: 1, axisLabel: { formatter: (v) => f.dateShort(v), interval: 29 } },
    ],
    yAxis: [{ type: "value", gridIndex: 0, splitNumber: 3 }, { type: "value", gridIndex: 1, min: lo, max: hi, interval: step }],
    series: [
      { name: FIT, type: "line", data: pad(pmc.map((r) => r.ctl)), color: T.fitness, areaStyle: { color: T.fitness, opacity: 0.12 }, z: 3,
        markLine: { silent: true, symbol: "none", label: { formatter: t("today"), color: T.text3, fontSize: 10, position: "insideEndTop" }, lineStyle: { color: T.axis, type: "solid" }, data: [{ xAxis: pmc[n - 1].date }] } },
      { name: FAT, type: "line", data: pad(pmc.map((r) => r.atl)), color: T.fatigue, z: 4 },
      { name: `${FIT} ·`, type: "line", data: tail("ctl"), color: T.fitness, lineStyle: { type: [5, 4], width: 2 }, silent: true },
      { name: `${FAT} ·`, type: "line", data: tail("atl"), color: T.fatigue, lineStyle: { type: [5, 4], width: 2 }, silent: true },
      { name: FORM, type: "line", xAxisIndex: 1, yAxisIndex: 1, data: pad(pmc.map((r) => r.tsb)), color: T.text1, lineStyle: { width: 1.6 },
        markArea: { silent: true, data: zones.map(([a, b, c, op]) => [{ yAxis: Math.max(a, lo), itemStyle: { color: c, opacity: op } }, { yAxis: Math.min(b, hi) }]) },
        markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: T.axis, type: "solid" }, data: [{ yAxis: 0 }] } },
      { name: `${FORM} ·`, type: "line", xAxisIndex: 1, yAxisIndex: 1, data: tail("tsb"), color: T.text1, lineStyle: { type: [5, 4], width: 1.6 }, silent: true },
    ],
  });
}

// ---------------------------------------------------------------- last session
function lastCard(d) {
  const a = d.last_activity;
  if (!a) return card({ title: t("Last session"), body: empty(t("No sessions")) });
  const sp = sport(a.sport);
  const speed = a.sport === "run" ? `${f.pace(a.avg_speed)}<small>/km</small>` : a.sport === "bike" ? `${f.kmh(a.avg_speed)}<small>km/h</small>` : "–";
  return card({
    title: t("Last session"),
    sub: `${f.dateDay(a.date)} · ${f.timeOf(a.start_local)}`,
    actions: `<a class="btn" href="#/activity/${a.id}">${t("Open")}</a>`,
    body: `
      <div class="last-act">
        <div class="last-route" style="--c:${sp.color}">${routeSvg(a.route, { w: 132, h: 110, color: sp.color, stroke: 2.4 }) || `<span class="big-ic">${sportIcon(a.sport, 40)}</span>`}</div>
        <div>
          <div class="goal-name">${f.esc(a.name || sp.label)}</div>
          <div class="muted">${sp.label}</div>
        </div>
      </div>
      <div class="stat-grid two">
        ${a.distance > 0 ? stat(t("Distance"), f.km(a.distance), "km") : ""}
        ${stat(t("Duration"), f.hm(a.moving_time))}
        ${a.distance > 0 && (a.sport === "run" || a.sport === "bike") ? stat(a.sport === "run" ? t("Pace") : t("Speed"), speed) : ""}
        ${stat(t("Average HR"), f.num(a.avg_hr), "bpm")}
      </div>`,
  });
}

// ---------------------------------------------------------------- a year of training
function yearCard(d) {
  const heat = d.heat || [];
  const active = heat.filter((r) => r.load > 0);
  let streak = 0, best = 0;
  for (const r of heat) { streak = r.load > 0 ? streak + 1 : 0; best = Math.max(best, streak); }
  const km = heat.reduce((s, r) => s + (r.run_km || 0), 0);
  return card({
    title: t("A year of training"),
    sub: t("Each square is one day · the brighter, the bigger the day's load"),
    actions: `<div class="pt-yfacts">
      ${km > 0 ? `<span><b class="num">${f.num(km)}</b> ${t("km run")}</span>` : ""}
      <span><b class="num">${f.num(active.length)}</b> ${t("active days")}</span>
      <span><b class="num">${f.num(best)}</b> ${t("days: longest streak")}</span></div>`,
    body: `<div class="pt-heatwrap" id="pt-heatwrap"><div class="chart" id="heat" style="height:200px"></div></div><div class="heat-legend" id="heat-legend"></div>`,
  });
}

