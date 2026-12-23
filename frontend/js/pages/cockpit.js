import { api } from "../api.js";
import { t, tn } from "../i18n.js";
import { T, SPORTS, sport, sportIcon, ttRow, ttTitle } from "../theme.js";
import { card, chart, stat, status, empty, routeSvg, formState, acwrState } from "../ui.js";
import * as f from "../fmt.js";

export async function render(view, { setActions }) {
  const d = await api.get("/api/cockpit");
  if (!d.pmc && !d.nights?.length) {
    view.innerHTML = card({ body: empty(t("No data yet"), t("Connect your Garmin key in Settings & sources: syncing starts right away."), `<a class="btn primary" href="#/settings">${t("Connect Garmin")}</a>`) });
    return;
  }
  setActions(`<span class="chip">${f.dateLong(d.today)}</span>`);

  view.innerHTML = `
    <div class="grid cockpit">
      <div class="span-4">${heroCard(d)}</div>
      <div class="span-4">${readinessCard(d.readiness)}</div>
      <div class="span-4">${goalCard(d)}</div>
      <div class="span-8">${weekCard(d)}</div>
      <div class="span-4">${nightCard(d)}</div>
      <div class="span-7">${card({ title: t("Fitness & fatigue"), sub: t("Last 120 days · impulse-response model (CTL 42 d, ATL 7 d)"), body: `<div class="chart tall" id="pmc"></div>` })}</div>
      <div class="span-5">${lastCard(d)}</div>
      <div class="span-12">${card({ title: t("A year of training"), sub: t("Daily load (hrTSS) — each square is one day"), body: `<div class="chart" id="heat" style="height:200px"></div><div class="heat-legend" id="heat-legend"></div>` })}</div>
    </div>`;

  drawPmc(d.pmc || []);
  drawHeat(d.heat || []);
}

// ---------------------------------------------------------------- hero: form gauge
function heroCard(d) {
  const fm = d.form || {};
  const [lvl, label] = formState(fm.tsb);
  const [alvl, alabel] = acwrState(fm.acwr);
  const lo = -40, hi = 25;
  const pos = (v) => ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * 100;
  const zones = [[-40, -30, "critical"], [-30, -10, "serious"], [-10, 5, "good"], [5, 15, "good2"], [15, 25, "warning"]];
  const gauge = `
    <div class="gauge" role="img" aria-label="${t("Form {tsb}: {label}", { tsb: f.signed(Math.round(fm.tsb ?? 0) || 0), label })}">
      <div class="gauge-track">${zones.map(([a, b, z]) => `<span class="gz gz-${z}" style="left:${pos(a)}%;width:${pos(b) - pos(a)}%"></span>`).join("")}</div>
      <div class="gauge-needle" style="left:${pos(fm.tsb ?? 0)}%"></div>
      <div class="gauge-labels"><span style="left:${pos(-35)}%">${t("overreaching")}</span><span style="left:${pos(-20)}%">${t("productive")}</span><span style="left:${pos(-2.5)}%">${t("balanced")}</span><span style="left:${pos(10)}%">${t("fresh")}</span><span style="left:${pos(20)}%">${t("transition")}</span></div>
    </div>`;
  return card({
    cls: "glow hero",
    body: `
      <div class="eyebrow">${t("Today's form · TSB")}</div>
      <div class="hero-row">
        <div class="hero-num">${f.signed(Math.round(fm.tsb ?? 0) || 0)}</div>
        <div>${status(lvl, label)}</div>
      </div>
      ${gauge}
      <div class="stat-grid four">
        ${stat(t("Fitness (CTL)"), f.num(fm.ctl), "", t("{ramp} / 7 d", { ramp: f.signed(fm.ramp, 1) }))}
        ${stat(t("Fatigue (ATL)"), f.num(fm.atl))}
        ${stat(t("Acute:chronic ratio"), f.num(fm.acwr, 2), "", status(alvl, alabel))}
        ${stat(t("Garmin VO2max"), d.garmin_vo2max ? f.num(d.garmin_vo2max.vo2max) : "–", "", d.vdot ? `VDOT ${f.num(d.vdot, 1)}` : "")}
      </div>`,
  });
}

// ---------------------------------------------------------------- morning readiness
const MODEL_SHORT = { vdot: "VDOT", riegel: "Riegel", cs: t("critical speed"), engine: t("cardiac engine"), workout: t("key sessions") };
const READY_ZONES = [[0, 30, "serious", t("recovery")], [30, 45, "warning", t("caution")], [45, 65, "good2", t("normal")], [65, 100, "good", t("ready")]];

function readinessCard(r) {
  if (!r || r.score == null) {
    return card({ title: t("Morning readiness"), body: empty(t("No score yet"), t("It takes about ten synced nights to set your baseline.")) });
  }
  const score = Math.round(r.score);
  const gauge = `
    <div class="gauge rd-gauge" role="img" aria-label="${t("Readiness {score} out of 100: {label}", { score, label: f.esc(t(r.label)) })}">
      <div class="gauge-track">${READY_ZONES.map(([a, b, z]) => `<span class="gz gz-${z}" style="left:${a}%;width:${b - a}%"></span>`).join("")}</div>
      <div class="gauge-needle" style="left:${Math.max(0, Math.min(100, r.score))}%"></div>
      <div class="gauge-labels">${READY_ZONES.map(([a, b, , l]) => `<span style="left:${(a + b) / 2}%">${l}</span>`).join("")}</div>
    </div>`;
  // z-scores clipped to ±3 on a diverging bar centred on 0 (your 28-day normal)
  const bars = (r.contrib || []).map((c) => {
    const z = Math.max(-3, Math.min(3, c.z));
    const w = (Math.abs(z) / 3) * 50;
    const tip = t("<b>{z} σ</b> vs your 28-day average · weight {w} %", { z: f.signed(c.z, 1), w: f.num(c.weight * 100) });
    return `<div class="rd-row" data-tip="${f.esc(tip)}"><span class="rd-lbl">${f.esc(t(c.label))}</span>
      <span class="rd-bar"><i class="rd-mid"></i><i class="rd-fill" style="${z >= 0 ? `left:50%` : `left:${50 - w}%`};width:${w}%;background:${z >= 0 ? T.pos : T.neg}"></i></span>
      <span class="rd-val num">${f.signed(c.z, 1)}</span></div>`;
  }).join("");
  const engine = r.engine_resid != null && Math.abs(r.engine_resid) >= 2
    ? `<div class="rd-note muted">${t("Engine on your last run: HR {delta} bpm vs your usual level", { delta: f.signed(r.engine_resid) })}</div>` : "";
  return card({
    title: t("Morning readiness"),
    sub: t("Night of {date} · signals vs your last 28 days", { date: f.dateShort(r.date) }),
    actions: `<a class="btn" href="#/sleep">${t("History")}</a>`,
    body: `
      <div class="hero-row"><div class="hero-num">${score}<span class="hero-unit">/100</span></div>${status(r.level, t(r.label))}</div>
      ${gauge}
      <div class="rd-bars">${bars}</div>
      <div class="rd-axis muted"><span>${t("below your normal")}</span><span>${t("above")}</span></div>
      ${r.divergence_note ? `<div class="callout warn rd-div">${status("warning", t("Feel ≠ signals"))} ${f.esc(t(r.divergence_note))}</div>` : ""}
      ${engine}`,
  });
}

// ---------------------------------------------------------------- goals
function goalCard(d) {
  const goals = d.goals || [];
  if (!goals.length) return card({ title: t("Goals"), body: empty(t("No upcoming goals"), "", `<a class="btn" href="#/settings">${t("Add")}</a>`) });
  const main = goals.find((g) => g.priority === "A") || goals[0];
  const others = goals.filter((g) => g !== main).slice(0, 3);
  const pred = main.predicted, target = main.target_time;
  const range = main.predicted_range;
  let bullet = "";
  if (pred && target) {
    const vals = [pred, target, ...(range || [])];
    const lo = Math.min(...vals) * 0.985, hi = Math.max(...vals) * 1.015;
    const p = (v) => ((v - lo) / (hi - lo)) * 100;
    const gap = pred - target;
    const by = MODEL_SHORT[main.predicted_by] || t("several models");
    const rangeText = range ? t("{lo} to {hi}", { lo: f.duration(range[0]), hi: f.duration(range[1]) }) : "—";
    bullet = `
      <div class="bullet" role="img" aria-label="${t("Prediction {pred} (range {range}) for a goal of {target}", { pred: f.duration(pred), range: rangeText, target: f.duration(target) })}">
        <div class="bullet-track"></div>
        ${range ? `<div class="bullet-range" style="left:${p(range[0])}%;width:${p(range[1]) - p(range[0])}%" data-tip="${f.esc(t("Range <b>{lo} – {hi}</b> (the model's average error on your past races)", { lo: f.duration(range[0]), hi: f.duration(range[1]) }))}"></div>` : ""}
        <div class="bullet-target" style="left:${p(target)}%"><span>${t("goal {time}", { time: f.duration(target) })}</span></div>
        <div class="bullet-pred" style="left:${p(pred)}%" data-tip="${f.esc(t("<b>{time}</b> predicted · ensemble of 5 models, mostly {by}", { time: f.duration(pred), by }))}"><span>${t("predicted {time}", { time: f.duration(pred) })}</span></div>
      </div>
      <div class="goal-gap">${gap > 0 ? t("<b>{gap}</b> still to gain", { gap: f.duration(gap) }) : t("Goal <b>on track</b> ({margin} to spare)", { margin: f.duration(-gap) })}<span class="muted"> · ${t("prediction (ensemble of 5 models, mostly {by})", { by })}</span></div>`;
  }
  return card({
    title: t("Next goal"),
    actions: `<span class="chip">${t("Priority {p}", { p: f.esc(main.priority || "–") })}</span><a class="btn" href="#/profile">${t("Details")}</a>`,
    body: `
      <div class="countdown"><span class="cd-num">${main.days_to}</span><span class="cd-unit">${tn(main.days_to, "day", "days")}</span></div>
      <div class="goal-name">${f.esc(main.name)}</div>
      <div class="muted">${f.dateLong(main.date)}${main.distance ? ` · ${f.km(main.distance, main.distance < 10000 ? 1 : 0)} km` : ""}</div>
      ${bullet}
      <div class="goal-list">${others.map((g) => `
        <div class="goal-row"><span class="chip">${f.relDays(g.days_to)}</span><span class="gname">${f.esc(g.name)}</span>
        <span class="num dim">${g.target_time ? f.duration(g.target_time) : ""}${g.predicted ? ` <span class="muted">/ ${f.duration(g.predicted)}</span>` : ""}</span></div>`).join("")}
      </div>`,
  });
}

// ---------------------------------------------------------------- last night
const HRV_STATUS = {
  BALANCED: ["good", t("Balanced HRV")], UNBALANCED: ["warning", t("Unbalanced HRV")],
  LOW: ["serious", t("Low HRV")], POOR: ["critical", t("Poor HRV")],
};

function nightCard(d) {
  // today's row can be partial (daily summary synced before the night): use the latest full night
  const n = (d.nights || []).find((x) => x.sleep_seconds);
  if (!n || !n.sleep_seconds) {
    return card({ title: t("Last night"), body: empty(t("No night yet"), t("Sleep data comes in with Garmin.")) });
  }
  const tot = n.sleep_seconds + (n.awake_seconds || 0);
  const seg = (v, c, tip) => v ? `<span style="width:${(v / tot) * 100}%;background:${c}" data-tip="${f.esc(tip)}"></span>` : "";
  const [hrvLvl, hrvLbl] = HRV_STATUS[n.hrv_status] || ["neutral", "—"];
  const scoreLvl = n.sleep_score >= 80 ? "good" : n.sleep_score >= 60 ? "warning" : "serious";
  return card({
    title: t("Last night"),
    sub: `${f.dateShort(n.date)} · ${f.timeOf(n.sleep_start)} → ${f.timeOf(n.sleep_end)}`,
    actions: `<a class="btn" href="#/sleep">${t("Details")}</a>`,
    body: `
      <div class="hero-row"><div class="hero-num sm">${f.hm(n.sleep_seconds)}</div>${n.sleep_score ? status(scoreLvl, t("score {n}", { n: n.sleep_score })) : ""}</div>
      <div class="stage-bar">${seg(n.deep_seconds, T.deep, t("<b>{time}</b> deep", { time: f.hm(n.deep_seconds) }))}${seg(n.light_seconds, T.light, t("<b>{time}</b> light", { time: f.hm(n.light_seconds) }))}${seg(n.rem_seconds, T.rem, t("<b>{time}</b> REM", { time: f.hm(n.rem_seconds) }))}${seg(n.awake_seconds, T.awake, t("<b>{time}</b> awake", { time: f.hm(n.awake_seconds) }))}</div>
      <div class="legend" style="margin:8px 0 14px"><span><i style="background:${T.deep}"></i>${t("Deep")}</span><span><i style="background:${T.light}"></i>${t("Light")}</span><span><i style="background:${T.rem}"></i>${t("REM")}</span><span><i style="background:${T.awake}"></i>${t("Awake")}</span></div>
      <dl class="kv">
        <dt>${t("Overnight HRV")}</dt><dd>${f.num(n.hrv_overnight)} ms ${n.hrv_status ? status(hrvLvl, hrvLbl) : ""}</dd>
        <dt>${t("Resting HR")}</dt><dd>${f.num(n.resting_hr)} bpm</dd>
        <dt>${t("Body Battery max")}</dt><dd>${f.num(n.body_battery_high)}</dd>
        <dt>${t("Stress during sleep")}</dt><dd>${f.num(n.sleep_stress)}</dd>
      </dl>`,
  });
}

// ---------------------------------------------------------------- week strip
function weekCard(d) {
  const ws = f.parseDate(d.week_start);
  const days = Array.from({ length: 7 }, (_, i) => f.addDays(ws, i));
  const acts = d.week || [];
  const cur = acts.filter((a) => a.date >= d.week_start);
  const todayIso = d.today;
  // previous 4 weeks, cut at the same weekday so a week in progress compares fairly
  const dow = (f.parseDate(todayIso).getDay() + 6) % 7;
  const prev = [1, 2, 3, 4].flatMap((k) => {
    const s = f.isoDate(f.addDays(ws, -7 * k)), e = f.isoDate(f.addDays(ws, -7 * k + dow));
    return acts.filter((a) => a.date >= s && a.date <= e);
  });
  const sum = (arr, fn) => arr.reduce((s, a) => s + (fn(a) || 0), 0);
  const runKm = (arr) => sum(arr.filter((a) => a.sport === "run"), (a) => a.distance) / 1000;
  const hours = (arr) => sum(arr, (a) => a.moving_time) / 3600;
  const load = (arr) => sum(arr, (a) => a.load);
  const delta = (v, r) => {
    if (!r) return "";
    const pct = f.signed(((v / r) - 1) * 100);
    return dow === 6 ? t("{pct} % vs 4-wk avg.", { pct }) : t("{pct} % vs same point, 4-wk avg.", { pct });
  };
  const cols = days.map((day) => {
    const iso = f.isoDate(day);
    const list = cur.filter((a) => a.date === iso);
    const pills = list.map((a) => {
      const sp = sport(a.sport);
      const name = a.strava?.name || a.name || sp.label;
      const main = a.distance > 0 ? `${f.km(a.distance)} km` : f.hm(a.moving_time);
      return `<a class="pill" href="#/activity/${a.id}" style="--c:${sp.color}" data-tip="${f.esc(`<b>${main}</b> · ${f.hm(a.moving_time)}<br>${f.esc(name)}<br>${t("load {n}", { n: f.num(a.load) })}`)}">
        <span class="pill-ic">${sportIcon(a.sport, 14)}</span><span class="pill-t">${main}</span></a>`;
    }).join("");
    return `<div class="wday ${iso === todayIso ? "today" : ""} ${iso > todayIso ? "future" : ""}">
      <div class="wday-h">${f.WEEKDAYS[(day.getDay() + 6) % 7]} <b>${day.getDate()}</b></div>
      <div class="wday-b">${pills || `<span class="rest">${iso > todayIso ? "" : t("rest")}</span>`}</div></div>`;
  }).join("");
  return card({
    title: t("This week"),
    sub: t("{start} to {end}", { start: f.dateShort(d.week_start), end: f.dateShort(f.isoDate(days[6])) }),
    actions: `<a class="btn" href="#/journal">${t("Training log")}</a>`,
    body: `<div class="week-strip">${cols}</div>
      <div class="stat-grid four" style="margin-top:14px">
        ${stat(t("Run"), f.num(runKm(cur), 1), "km", delta(runKm(cur), runKm(prev) / 4))}
        ${stat(t("Total volume"), f.num(hours(cur), 1), "h", delta(hours(cur), hours(prev) / 4))}
        ${stat(t("Load"), f.num(load(cur)), "", delta(load(cur), load(prev) / 4))}
        ${stat(t("Sessions"), f.num(cur.length), "", t("{n} on average at this point", { n: f.num(prev.length / 4, 1) }))}
      </div>`,
  });
}

// ---------------------------------------------------------------- last activity
function lastCard(d) {
  const a = d.last_activity;
  if (!a) return card({ title: t("Last session"), body: empty(t("No sessions")) });
  const sp = sport(a.sport);
  const name = a.strava?.name || a.name;
  const pace = a.sport === "run" ? `${f.pace(a.avg_speed)}<small>/km</small>` : a.sport === "bike" ? `${f.kmh(a.avg_speed)}<small>km/h</small>` : "–";
  return card({
    title: t("Last session"),
    sub: `${f.dateDay(a.date)} · ${f.timeOf(a.start_local)}`,
    actions: `<a class="btn" href="#/activity/${a.id}">${t("Open")}</a>`,
    body: `
      <div class="last-act">
        <div class="last-route" style="--c:${sp.color}">${routeSvg(a.route, { w: 132, h: 110, color: sp.color, stroke: 2.4 }) || `<span class="big-ic">${sportIcon(a.sport, 40)}</span>`}</div>
        <div>
          <div class="goal-name">${f.esc(name)}</div>
          <div class="muted">${sp.label}${a.location_name ? ` · ${f.esc(a.location_name)}` : ""}</div>
          ${a.strava?.description ? `<p class="desc">${f.esc(a.strava.description)}</p>` : ""}
        </div>
      </div>
      <div class="stat-grid three">
        ${stat(t("Distance"), f.km(a.distance), "km")}
        ${stat(t("Duration"), f.hm(a.moving_time))}
        ${stat(a.sport === "run" ? t("Pace") : t("Speed"), pace)}
        ${stat(t("Average HR"), f.num(a.avg_hr), "bpm")}
        ${stat(t("Load"), f.num(a.load))}
        ${stat(t("Training effect"), f.num(a.aerobic_te, 1), "", a.rpe ? `RPE ${f.num(a.rpe)}/10` : "")}
      </div>`,
  });
}

// ---------------------------------------------------------------- charts
function drawPmc(pmc) {
  if (!pmc.length) return;
  const dates = pmc.map((r) => r.date);
  const CTL = t("Fitness (CTL)"), ATL = t("Fatigue (ATL)"), TSB = t("Form (TSB)");
  chart("#pmc", {
    animation: false,
    legend: { top: 0, left: 0, data: [{ name: CTL, icon: "rect" }, { name: ATL, icon: "rect" }, { name: TSB, icon: "roundRect" }], itemWidth: 14, itemHeight: 3 },
    grid: [{ left: 36, right: 12, top: 30, height: "52%" }, { left: 36, right: 12, top: "72%", bottom: 26 }],
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    tooltip: {
      trigger: "axis",
      formatter: (ps) => {
        const r = pmc[ps[0].dataIndex];
        return ttTitle(f.dateDay(r.date)) + ttRow(T.fitness, f.num(r.ctl), t("fitness")) + ttRow(T.fatigue, f.num(r.atl), t("fatigue"))
          + ttRow(r.tsb >= 0 ? T.pos : T.neg, f.signed(r.tsb), t("form"), true) + ttRow(T.text3, f.num(r.load), t("daily load"), true);
      },
    },
    xAxis: [
      { type: "category", data: dates, gridIndex: 0, axisLabel: { show: false }, axisLine: { show: false } },
      { type: "category", data: dates, gridIndex: 1, axisLabel: { formatter: (v) => f.dateShort(v), interval: 29 } },
    ],
    yAxis: [{ type: "value", gridIndex: 0, splitNumber: 3 }, { type: "value", gridIndex: 1, splitNumber: 2 }],
    series: [
      { name: CTL, type: "line", data: pmc.map((r) => r.ctl), color: T.fitness, areaStyle: { color: T.fitness, opacity: 0.1 } },
      { name: ATL, type: "line", data: pmc.map((r) => r.atl), color: T.fatigue },
      { name: TSB, type: "bar", xAxisIndex: 1, yAxisIndex: 1, barMaxWidth: 4, color: T.pos,
        data: pmc.map((r) => ({ value: r.tsb, itemStyle: { color: r.tsb >= 0 ? T.pos : T.neg, borderRadius: r.tsb >= 0 ? [2, 2, 0, 0] : [0, 0, 2, 2] } })) },
    ],
  });
}

export function drawHeat(heat) {
  if (!heat.length) return;
  const vals = heat.map((r) => r.load).filter((v) => v > 0).sort((a, b) => a - b);
  const p95 = vals[Math.floor(vals.length * 0.95)] || 100;
  const start = heat[0].date, end = heat[heat.length - 1].date;
  // ECharts wants Sunday-first day names
  const dayInitials = [f.WEEKDAY_INITIALS[6], ...f.WEEKDAY_INITIALS.slice(0, 6)];
  chart("#heat", {
    animation: false,
    tooltip: {
      formatter: (p) => {
        const r = heat.find((x) => x.date === p.data[0]);
        return ttTitle(f.dateLong(p.data[0])) + (r && r.load > 0 ? ttRow(T.seq[6], f.num(r.load), t("load"), true) + (r.run_km ? ttRow(SPORTS.run.color, `${f.num(r.run_km, 1)} km`, t("run")) : "") : t("rest"));
      },
    },
    visualMap: { show: false, min: 1, max: p95, inRange: { color: T.seq.slice(0, 9) }, outOfRange: { color: T.surface3 } },
    calendar: {
      range: [start, end], top: 22, left: 34, right: 8, bottom: 4, cellSize: ["auto", 18],
      splitLine: { show: false },
      itemStyle: { color: T.surface2, borderColor: T.surface, borderWidth: 3 },
      dayLabel: { firstDay: 1, nameMap: dayInitials, color: T.text3, fontSize: 10 },
      monthLabel: { nameMap: f.MONTH_NAMES, color: T.text3, fontSize: 11 },
      yearLabel: { show: false },
    },
    series: [{ type: "heatmap", coordinateSystem: "calendar", data: heat.map((r) => [r.date, r.load > 0 ? Math.round(r.load) : 0]) }],
  });
  const leg = document.getElementById("heat-legend");
  leg.innerHTML = `<span class="muted">${t("rest")}</span><i style="background:${T.surface2}"></i>${[0, 2, 4, 6, 8].map((i) => `<i style="background:${T.seq[i]}"></i>`).join("")}<span class="muted">≥ ${f.num(p95)} hrTSS</span>`;
}
