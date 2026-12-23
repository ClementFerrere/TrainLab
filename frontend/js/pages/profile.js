// Athlete profile: Runner Matrix, backtested race predictions, speed-duration
// curve, durability and the speed <-> heart-rate "engine".
import { api } from "../api.js";
import { T, SPORTS, ttRow, ttTitle } from "../theme.js";
import { card, chart, empty, seg, onSeg } from "../ui.js";
import { t, tn } from "../i18n.js";
import * as f from "../fmt.js";

// Model identity: categorical slots 1..5 in fixed order (most important first).
const MODEL_ORDER = ["workout", "vdot", "riegel", "cs", "engine"];
const MC = {
  workout: SPORTS.run.color, vdot: SPORTS.bike.color, riegel: SPORTS.swim.color,
  cs: SPORTS.strength.color, engine: SPORTS.racket.color, ensemble: T.text1,
};
const DIST_ORDER = ["5 km", "10 km", "Half", "Marathon"];
const DIST_SHORT = { "5 km": "5 km", "10 km": "10 km", Half: t("Half marathon"), Marathon: t("Marathon") };

// x positions for duration charts (log10 of seconds)
const LOG_TICKS = [30, 60, 300, 1200, 3600, 7200];
const lg = (s) => Math.log10(s);
const durLabel = (s) => (s < 60 ? `${Math.round(s)} s` : s < 3600 ? `${Math.round(s / 60)} min` : `${f.num(s / 3600, s % 3600 ? 1 : 0)} h`);
const durFromLog = (x) => durLabel(Math.round(10 ** x));

const hms = (s) => (f.isNum(s) ? f.duration(s, { hms: s >= 3600 }) : "–");
const paceOf = (v) => (f.isNum(v) && v > 0 ? 1000 / v : null); // m/s -> s/km
const kmhPace = (kmh) => (f.isNum(kmh) && kmh > 0 ? f.paceSec(3600 / kmh) : "–");
const pctS = (v, d = 1) => (f.isNum(v) ? `${v > 0 ? "+" : v < 0 ? "−" : ""}${f.num(Math.abs(v), d)} %` : "–");
const fmt3 = (v, d = 3) => (f.isNum(v) ? v.toLocaleString(f.locale, { minimumFractionDigits: d, maximumFractionDigits: d }) : "–");
// pace axis (s/km, inverted) with bounds aligned on a round step so ticks stay regular
function paceAxis(vals, step = 30) {
  const v = vals.filter(f.isNum);
  const lo = Math.floor((Math.min(...v) - 3) / step) * step, hi = Math.ceil((Math.max(...v) + 3) / step) * step;
  const span = hi - lo;
  const interval = span / step > 8 ? step * Math.ceil(span / step / 6) : step;
  return { type: "value", inverse: true, min: Math.floor(lo / interval) * interval, max: Math.ceil(hi / interval) * interval, interval,
    axisLabel: { formatter: (x) => f.paceSec(x) }, splitLine: { lineStyle: { color: T.grid } } };
}
const section = (title, sub = "") => `<div class="pf-section"><h3>${title}</h3>${sub ? `<span>${sub}</span>` : ""}</div>`;
const key = (m, round = true) => `<i class="pf-key${round ? " dot" : ""}" style="background:${MC[m]}"></i>`;
const atHr = (hr) => t("at {hr} bpm", { hr });

// ---------------------------------------------------------------- page
export async function render(view) {
  const [mx, pr, cv, en] = await Promise.allSettled([
    api.get("/api/profile/matrix", { ttl: 60000 }),
    api.get("/api/profile/predictions", { ttl: 60000 }),
    api.get("/api/profile/curves", { ttl: 60000 }),
    api.get("/api/profile/engine", { ttl: 60000 }),
  ]).then((rs) => rs.map((r) => (r.status === "fulfilled" ? r.value : null)));

  const hasMatrix = mx && mx.axes?.some((a) => a.score != null);
  const hasPred = pr && pr.distances && Object.keys(pr.distances).length;
  if (!hasMatrix && !hasPred) {
    view.innerHTML = card({ body: empty(t("Not enough data yet"), t("Your profile is built from your FIT files (speed–duration curves, steady windows). Let the Garmin sync finish.")) });
    return;
  }

  view.innerHTML = `
    ${section("Runner Matrix", mx?.past
      ? t("Six dimensions scored out of 100 · 100 = your best level since your data began · compared with 6 months ago ({date})", { date: f.dateShort(mx.past) })
      : t("Six dimensions scored out of 100 · 100 = your best level since your data began · compared with 6 months ago"))}
    <div class="grid">
      <div class="span-5">${radarCard(mx)}</div>
      <div class="span-7"><div class="pf-axes">${(mx?.axes || []).map((a) => axisCard(a, mx.history || [])).join("")}</div></div>
    </div>

    ${section(t("Predictions"), t("5 models, weighted by how accurate they have been on your own races"))}
    <div class="grid">
      <div class="span-12">${predictionsCard(pr)}</div>
      <div class="span-7">${card({ title: t("Backtest on your races"), sub: t("Each model's error had it predicted the day before the race · left = too optimistic, right = too pessimistic"), body: `<div class="pf-legend legend">${legendModels(true)}</div><div id="pf-backtest" class="chart" style="height:${Math.max(260, 60 + (pr?.backtest?.length || 0) * 50)}px"></div>` })}</div>
      <div class="span-5">${leaderboardCard(pr)}</div>
    </div>

    ${section(t("Speed–duration curve"), t("Your best pace held for each duration · grade-adjusted, near-flat windows only"))}
    <div class="grid">
      <div class="span-8">${card({ title: t("Best paces by duration"), sub: t("The higher the curve, the faster you are · dots = your records by distance (click = session) · your whole Garmin history"), body: `<div class="legend" id="pf-sd-legend"></div><div id="pf-sd" class="chart" style="height:330px"></div>` })}</div>
      <div class="span-4">${sdNumbersCard(cv, pr)}</div>
    </div>

    ${section(t("Durability"), t("How much of your speed you keep as fatigue builds up — decisive in marathons and triathlons"))}
    <div class="grid">
      <div class="span-6">${card({ title: t("Fresh vs fatigued"), sub: t("Best paces over 1 year: from the start, after 60 min and after 90 min of running"), body: `<div class="legend" id="pf-dur-legend"></div><div id="pf-dur" class="chart" style="height:250px"></div><div class="pf-di" id="pf-di"></div>` })}</div>
      <div class="span-6">${card({ title: t("Drift on your long runs"), sub: t("Slope at constant pace across the steady windows of each run ≥ 40 min · lower = more durable"), actions: seg("drift", [["hr", t("Heart rate")], ["gct", t("Ground contact")]], "hr"), body: `<div id="pf-drift" class="chart" style="height:290px"></div><div class="pf-note" id="pf-drift-note"></div>` })}</div>
    </div>

    ${section(t("Pace ↔ HR engine"), t("Your pace–heart rate relationship on steady windows (intervals excluded), month by month"))}
    <div class="grid">
      <div class="span-7">${card({ title: t("Family of monthly curves"), sub: t("One line per month (5th → 95th HR percentile) · the higher the line, the faster you run at the same HR"), body: `<div class="legend" id="pf-eng-legend"></div><div id="pf-engine" class="chart" style="height:330px"></div>` })}</div>
      <div class="span-5">${card({ title: t("Pace at a fixed HR"), sub: t("Engine fitted on the 42 days before each week"), body: `<div class="pf-tiles" id="pf-eng-tiles"></div><div class="legend" style="margin-top:10px"><span><i class="line" style="background:${T.seq[8]}"></i>${atHr(150)}</span><span><i class="line" style="background:${T.seq[4]}"></i>${atHr(165)}</span></div><div id="pf-engser" class="chart" style="height:220px"></div>` })}</div>
      <div class="span-12">${card({ title: t("Engine gap by session"), sub: t("Observed HR − expected HR at your pace according to the engine of the previous 42 days · positive = heart working harder than usual (fatigue, heat, illness) · click to open"), body: `<div class="legend"><span><i style="background:${T.neg}"></i>${t("HR higher than usual")}</span><span><i style="background:${T.pos}"></i>${t("HR lower")}</span><span><i class="line" style="background:${T.text2}"></i>${t("7-session rolling average")}</span></div><div id="pf-resid" class="chart" style="height:220px"></div>` })}</div>
    </div>`;

  if (hasMatrix) drawRadar(mx);
  drawSparks(mx);
  if (hasPred) drawBacktest(pr);
  if (cv) { drawSpeedDuration(cv); drawDurability(cv); drawDrift(cv, "hr"); onSeg(view, "drift", (k) => drawDrift(cv, k)); }
  if (en) { drawEngineFamily(en); drawEngineSeries(en); drawResiduals(en); }
}

// ---------------------------------------------------------------- Runner Matrix
export function radarCard(mx) {
  const a = mx?.archetype;
  return card({
    cls: "glow pf-radar-card",
    body: `
      ${a ? `<div class="pf-arch"><div class="eyebrow">${t("Archetype")}</div><div class="pf-arch-name">${f.esc(t(a.name))}</div>
        <div class="pf-arch-sub">${t("strength: <b>{strength}</b> · to work on: <b>{weakness}</b>", { strength: f.esc(t(a.strength)), weakness: f.esc(t(a.weakness)) })}</div></div>` : ""}
      <div class="legend pf-radar-legend"><span><i style="background:${T.seq[6]}"></i>${t("Today")}</span><span><i class="line" style="background:${T.text3}"></i>${t("6 months ago")}</span></div>
      <div id="pf-radar" class="chart" style="height:330px"></div>`,
  });
}

// matrix axis key -> field of the weekly history records
const AXIS_HIST = { speed: "speed", endurance: "endurance", resilience: "resilience", physiology: "vo2max", economy: "economy", recovery: "hrv" };

function axisValue(a, hist) {
  const last = hist[hist.length - 1] || {};
  switch (a.key) {
    case "speed":
    case "endurance":
      return `${f.num(a.value, 1)} km/h <span class="muted">· ${kmhPace(a.value)}/km</span>`;
    case "resilience":
      return `${f.signed(a.value, 1)} bpm/h`;
    case "physiology":
      return `VO2max ${f.num(a.value, 1)}${f.isNum(last.engine160) ? ` <span class="muted">· ${t("{pace}/km at {hr} bpm", { pace: kmhPace(last.engine160), hr: 160 })}</span>` : ""}`;
    case "economy":
      return `${f.num(a.value, 2)} <span class="muted">${t("m/s per W/kg")}</span>`;
    case "recovery":
      return `HRV ${f.num(a.value)} ms${f.isNum(last.rhr) ? ` <span class="muted">· ${t("resting HR {rhr} · sleep {sleep}", { rhr: f.num(last.rhr), sleep: f.num(last.sleep) })}</span>` : ""}`;
    default:
      return f.num(a.value, 2);
  }
}

export function axisCard(a, hist) {
  const sc = a.score, past = a.score_6m;
  const d = f.isNum(sc) && f.isNum(past) ? sc - past : null;
  const dir = d == null ? "" : d >= 0.5 ? "up" : d <= -0.5 ? "down" : "flat";
  const arrow = dir === "up" ? "▲" : dir === "down" ? "▼" : "■";
  return `
    <div class="pf-axis">
      <div class="pf-axis-head">
        <span class="pf-axis-name">${f.esc(t(a.label))}</span>
        <span class="pf-score">${f.isNum(sc) ? f.num(sc) : "–"}<small>/100</small></span>
      </div>
      <div class="pf-scorebar" role="img" aria-label="${f.esc(t("Score {score} out of 100, {past} 6 months ago", { score: f.num(sc), past: f.num(past) }))}">
        <i style="width:${f.isNum(sc) ? sc : 0}%"></i>
        ${f.isNum(past) ? `<b style="left:${past}%" data-tip="${f.esc(t("<b>{score}</b> 6 months ago", { score: f.num(past) }))}"></b>` : ""}
      </div>
      <div class="pf-axis-val">${axisValue(a, hist)}</div>
      ${d != null ? `<div class="pf-delta ${dir}"><span class="arr">${arrow}</span> ${t("{delta} pts in 6 months", { delta: f.signed(d) })}</div>` : `<div class="pf-delta muted">${t("not enough history yet")}</div>`}
      <div class="pf-spark" id="pf-spark-${a.key}"></div>
      <p class="pf-desc">${f.esc(t(a.desc))}</p>
    </div>`;
}

export function drawRadar(mx) {
  const axes = mx.axes;
  chart("#pf-radar", {
    animation: false,
    tooltip: {
      trigger: "item",
      formatter: (p) => ttTitle(p.name) + axes.map((a, i) => `<div class="tt-row"><span class="tt-val">${f.isNum(p.value[i]) ? f.num(p.value[i]) : "–"}</span><span>${f.esc(t(a.label))}</span></div>`).join(""),
    },
    radar: {
      center: ["50%", "53%"], radius: "68%", startAngle: 90, splitNumber: 4, shape: "polygon",
      indicator: axes.map((a) => ({ name: `${t(a.label)}\n${f.isNum(a.score) ? f.num(a.score) : "–"}`, max: 100, min: 0 })),
      axisName: { color: T.text2, fontSize: 12, lineHeight: 16 },
      splitLine: { lineStyle: { color: T.grid } },
      splitArea: { areaStyle: { color: ["rgba(255,255,255,0.012)", "rgba(255,255,255,0.03)"] } },
      axisLine: { lineStyle: { color: T.grid } },
    },
    series: [{
      type: "radar", symbol: "circle", symbolSize: 7,
      data: [
        { name: t("6 months ago"), value: axes.map((a) => a.score_6m ?? 0), lineStyle: { color: T.text3, width: 1.5 }, itemStyle: { color: T.text3 }, areaStyle: { opacity: 0 } },
        { name: t("Today"), value: axes.map((a) => a.score ?? 0), lineStyle: { color: T.seq[6], width: 2 }, itemStyle: { color: T.seq[6], borderColor: T.surface, borderWidth: 2 }, areaStyle: { color: T.seq[5], opacity: 0.22 } },
      ],
    }],
  });
}

export function drawSparks(mx) {
  const hist = mx?.history || [];
  for (const a of mx?.axes || []) {
    const k = AXIS_HIST[a.key];
    const pts = hist.filter((h) => f.isNum(h[k])).map((h) => [h.date, a.key === "recovery" ? Math.exp(h[k]) : h[k]]);
    if (pts.length < 3) continue;
    const vals = pts.map((p) => p[1]);
    const lo = Math.min(...vals), hi = Math.max(...vals), pad = (hi - lo) * 0.12 || 0.1;
    chart(`#pf-spark-${a.key}`, {
      animation: false,
      grid: { left: 2, right: 2, top: 4, bottom: 2 },
      xAxis: { type: "time", show: false },
      yAxis: { type: "value", show: false, min: lo - pad, max: hi + pad, inverse: a.key === "resilience" },
      tooltip: {
        trigger: "axis", axisPointer: { type: "line" },
        formatter: (ps) => ttTitle(f.dateShort(ps[0].value[0])) + ttRow(T.seq[6], fmtRaw(a.key, ps[0].value[1]), f.esc(t(a.label).toLowerCase())),
      },
      series: [{ type: "line", data: pts, showSymbol: false, lineStyle: { width: 1.5, color: T.seq[6] }, areaStyle: { color: T.seq[6], opacity: 0.08 } }],
    });
  }
}

function fmtRaw(k, v) {
  if (!f.isNum(v)) return "–";
  if (k === "speed" || k === "endurance") return `${kmhPace(v)}/km`;
  if (k === "resilience") return `${f.signed(v, 1)} bpm/h`;
  if (k === "physiology") return `VO2max ${f.num(v, 1)}`;
  if (k === "economy") return f.num(v, 2);
  if (k === "recovery") return `HRV ${f.num(v)} ms`;
  return f.num(v, 1);
}

// ---------------------------------------------------------------- predictions
function legendModels(withEnsemble = false) {
  return MODEL_ORDER.map((m) => `<span>${key(m)}${f.esc(MODEL_LABEL[m])}</span>`).join("")
    + (withEnsemble ? `<span><i class="pf-key diamond" style="background:${MC.ensemble}"></i>${t("Ensemble")}</span>` : "");
}
const MODEL_LABEL = { workout: t("Key sessions"), vdot: t("VDOT (Daniels)"), riegel: t("Personal Riegel"), cs: t("Critical speed"), engine: t("Cardiac engine") };

function goalFor(pr, dist) {
  return (pr.goals || []).find((g) => g.distance && Math.abs(g.distance / dist - 1) < 0.02 && g.target_time);
}

// `simple`: the public edition's wording (no goals, no backtest vocabulary)
export function predictionsCard(pr, { simple = false } = {}) {
  if (!pr?.distances) return card({ title: t("Predictions"), body: empty(t("No prediction yet")) });
  const rows = DIST_ORDER.filter((n) => pr.distances[n]).map((n) => predRow(n, pr.distances[n], simple ? null : goalFor(pr, pr.distances[n].distance))).join("");
  return card({
    title: t("Predictions by distance"),
    sub: simple
      ? t("White bar = the combined prediction and its usual error · the bigger a dot, the more that model is trusted for this distance")
      : t("White bar = ensemble and its error margin (± mean backtest error) · dot size = the model's weight for this distance"),
    body: `<div class="legend pf-plegend">${legendModels()}<span><i class="pf-key" style="background:rgba(238,240,244,.35)"></i>${simple ? t("Combined ± usual error") : t("Ensemble ± margin")}</span>${simple ? "" : `<span><i class="pf-key" style="background:${T.warning}"></i>${t("Goal")}</span>`}</div><div class="pf-preds">${rows}</div>`,
  });
}

function predRow(name, d, goal) {
  const vals = MODEL_ORDER.map((m) => d.preds[m]).filter(f.isNum);
  const pts = [...vals, ...(d.range || []), d.ensemble, goal?.target_time].filter(f.isNum);
  let lo = Math.min(...pts), hi = Math.max(...pts);
  const pad = (hi - lo) * 0.06 || lo * 0.02;
  lo -= pad; hi += pad;
  const x = (secs) => ((secs - lo) / (hi - lo)) * 100;
  const ticks = niceTimeTicks(lo, hi);
  const gap = goal && d.ensemble ? d.ensemble - goal.target_time : null;
  const dots = MODEL_ORDER.filter((m) => f.isNum(d.preds[m])).map((m) => {
    const w = d.weights?.[m] || 0;
    const size = 8 + Math.round(16 * Math.sqrt(w));
    return `<span class="pf-dot" style="left:${x(d.preds[m])}%;width:${size}px;height:${size}px;background:${MC[m]};opacity:${0.55 + 0.45 * Math.min(1, w * 2)}"
      data-tip="${f.esc(t("<b>{time}</b> {model}<br>weight {pct} %", { time: hms(d.preds[m]), model: MODEL_LABEL[m], pct: f.num(w * 100) }))}"></span>`;
  }).join("");
  const range = d.range ? `<span class="pf-band" style="left:${x(d.range[0])}%;width:${x(d.range[1]) - x(d.range[0])}%"></span>` : "";
  const ens = f.isNum(d.ensemble) ? `<span class="pf-ens" style="left:${x(d.ensemble)}%" data-tip="${f.esc(t("<b>{time}</b> ensemble<br>{lo} – {hi}", { time: hms(d.ensemble), lo: hms(d.range?.[0]), hi: hms(d.range?.[1]) }))}"></span>` : "";
  const tgt = goal ? `<span class="pf-target" style="left:${x(goal.target_time)}%"><em>${t("goal {time}", { time: hms(goal.target_time) })}</em></span>` : "";
  const list = MODEL_ORDER.filter((m) => f.isNum(d.preds[m])).map((m) => `
    <div class="pf-mrow">${key(m)}<span class="pf-mname">${MODEL_LABEL[m]}</span><span class="num">${hms(d.preds[m])}</span>
      <span class="pf-wbar"><i style="width:${(d.weights?.[m] || 0) * 100}%;background:${MC[m]}"></i></span><span class="num muted pf-wpct">${f.num((d.weights?.[m] || 0) * 100)} %</span></div>`).join("");
  return `
    <div class="pf-prow">
      <div class="pf-pleft">
        <div class="eyebrow">${DIST_SHORT[name]}</div>
        <div class="pf-ptime">${hms(d.ensemble)}</div>
        <div class="muted small">${d.range ? `${hms(d.range[0])} – ${hms(d.range[1])}` : ""} · ${f.paceSec(d.ensemble / (d.distance / 1000))}/km</div>
        ${goal ? `<div class="pf-goal">${f.esc(goal.name)} · ${f.relDays(goal.days_to)}<br>${gap > 0
          ? t("goal <b>{goal}</b> · <b>{gap}</b> to go", { goal: hms(goal.target_time), gap: hms(gap) })
          : t("goal <b>{goal}</b> · <b>{gap}</b> to spare", { goal: hms(goal.target_time), gap: hms(-gap) })}</div>` : ""}
      </div>
      <div class="pf-track">
        <div class="pf-rail"></div>${range}${tgt}${ens}${dots}
        <div class="pf-ticks">${ticks.map((tk) => `<span style="left:${x(tk)}%">${hms(tk)}</span>`).join("")}</div>
        <div class="pf-faster"><span>${t("← faster")}</span><span>${t("slower →")}</span></div>
      </div>
      <div class="pf-mlist">${list}</div>
    </div>`;
}

function niceTimeTicks(lo, hi) {
  const span = hi - lo;
  const steps = [5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
  const step = steps.find((s) => span / s <= 5) || 3600;
  const out = [];
  for (let secs = Math.ceil(lo / step) * step; secs <= hi; secs += step) out.push(secs);
  return out;
}

function leaderboardCard(pr) {
  if (!pr?.leaderboard) return card({ title: t("Model leaderboard"), body: empty(t("No race to evaluate against")) });
  const lb = [...pr.leaderboard].sort((a, b) => (a.mape ?? 99) - (b.mape ?? 99));
  const maxM = Math.max(...lb.map((r) => r.mape || 0), 1);
  const wr = pr.workout_ratio || {};
  const fracAt = (sec) => {
    const r = (pr.race_hr || []).reduce((best, x) => (!best || Math.abs(x.duration - sec) < Math.abs(best.duration - sec) ? x : best), null);
    return r ? r.frac : null;
  };
  const ratio = { alpha: fmt3(wr.alpha, 2), beta: fmt3(wr.beta, 3), races: tn(wr.n, "{n} race", "{n} races", { n: f.num(wr.n) }) };
  const desc = {
    workout: pr.best_session
      ? t("Your best interval session with 800–3,200 m reps over the last 6 weeks ({pace}/km), × your race speed / rep speed ratio (α {alpha}, β {beta}, learned from {races}).", { pace: f.paceSec(1000 / pr.best_session), ...ratio })
      : t("Your best interval session with 800–3,200 m reps over the last 6 weeks, × your race speed / rep speed ratio (α {alpha}, β {beta}, learned from {races}).", ratio),
    vdot: t("Daniels' VDOT from your best efforts ≥ 1 mile over the last 90 days — pessimistic when you don't do long all-out efforts."),
    riegel: t("Best race-like effort of the last 180 days, projected with your personal exponent {exp} ({std} = standard).", { exp: fmt3(pr.exponent), std: fmt3(1.06) }),
    cs: pr.cs
      ? t("Critical speed {pace}/km and D′ {dprime} m, fitted on your 2–7 min speed–duration curve (90 d).", { pace: f.paceSec(1000 / pr.cs.cs), dprime: f.num(pr.cs.d_prime) })
      : t("Critical speed fitted on your 2–7 min speed–duration curve (90 d)."),
    engine: t("Your speed according to the pace ↔ HR engine, at the HR you hold in races ({pct} % of max HR over 40 min), × a calibration of {cal} learned from your races.", { pct: f.num((fracAt(2400) || 0) * 100), cal: fmt3(pr.engine_calibration, 2) }),
  };
  const rows = lb.map((r) => {
    const m = r.model, isEns = m === "ensemble";
    return `<tr class="${isEns ? "pf-ens-row" : ""}">
      <td>${isEns ? `<i class="pf-key diamond" style="background:${MC.ensemble}"></i>` : key(m)}${f.esc(isEns ? t("Ensemble (weighted)") : MODEL_LABEL[m] || t(r.label))}</td>
      <td class="r"><span class="pf-mape"><i style="width:${((r.mape || 0) / maxM) * 100}%"></i></span>${f.isNum(r.mape) ? `${f.num(r.mape, 1)} %` : "–"}</td>
      <td class="r">${pctS(r.bias)}</td><td class="r">${f.num(r.n)}</td></tr>`;
  }).join("");
  return card({
    title: t("Model leaderboard"),
    sub: t("Mean absolute error (MAPE) and bias (+ = too pessimistic) on your races"),
    body: `
      <div class="table-wrap pf-lb"><table class="data"><thead><tr><th>${t("Model")}</th><th class="r">MAPE</th><th class="r">${t("Bias")}</th><th class="r">n</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="pf-method">${t("Each model is replayed the day before each race using only the data available up to then. The ensemble is an average weighted by the error measured on races of similar distance, evaluated <i>leave-one-out</i> (the race being scored never counts towards its own weights).")}</p>
      <div class="pf-mdesc">${MODEL_ORDER.map((m) => `<div>${key(m)}<b>${MODEL_LABEL[m]}</b> — ${desc[m]}</div>`).join("")}</div>`,
  });
}

function drawBacktest(pr) {
  const bt = pr.backtest || [];
  if (!bt.length) return;
  const names = bt.map((r) => `${f.dateShort(r.date)} ${r.date.slice(2, 4)} · ${raceShort(r)}`);
  const series = MODEL_ORDER.map((m) => ({
    name: MODEL_LABEL[m], type: "scatter", symbolSize: 9, z: 3,
    itemStyle: { color: MC[m], borderColor: T.surface, borderWidth: 2 },
    data: bt.map((r, i) => (f.isNum(r.errors[m]) ? { value: [clipErr(r.errors[m]), i], raw: r.errors[m], r, m } : null)).filter(Boolean),
  }));
  series.push({
    name: t("Ensemble"), type: "scatter", symbol: "diamond", symbolSize: 15, z: 5,
    itemStyle: { color: MC.ensemble, borderColor: T.surface, borderWidth: 2 },
    data: bt.map((r, i) => (f.isNum(r.errors.ensemble) ? { value: [clipErr(r.errors.ensemble), i], raw: r.errors.ensemble, r, m: "ensemble" } : null)).filter(Boolean),
    markLine: { silent: true, symbol: "none", lineStyle: { color: T.text3, width: 1, type: "solid" }, label: { show: false }, data: [{ xAxis: 0 }] },
    markArea: { silent: true, itemStyle: { color: "rgba(255,255,255,0.035)" }, data: [[{ xAxis: -3 }, { xAxis: 3 }]] },
  });
  chart("#pf-backtest", {
    animation: false,
    grid: { left: 190, right: 34, top: 10, bottom: 34 },
    tooltip: {
      trigger: "item",
      formatter: (p) => {
        const { r, m, raw } = p.data;
        const pred = r.preds[m];
        return ttTitle(`${f.dateLong(r.date)} · ${f.esc(r.name)}`)
          + ttRow(m === "ensemble" ? MC.ensemble : MC[m], pctS(raw), m === "ensemble" ? t("ensemble") : MODEL_LABEL[m])
          + `<div class="tt-row"><span class="tt-val">${hms(pred)}</span><span>${t("predicted")}</span></div>`
          + `<div class="tt-row"><span class="tt-val">${hms(r.actual)}</span><span>${t("actual · {km} km", { km: f.num(r.distance / 1000, 2) })}</span></div>`;
      },
    },
    xAxis: { type: "value", min: -20, max: 20, interval: 5, axisLabel: { formatter: (v) => (v <= -20 ? "≤ −20 %" : v >= 20 ? "≥ +20 %" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)} %`) }, splitLine: { lineStyle: { color: T.grid } } },
    yAxis: { type: "category", data: names, inverse: true, axisLabel: { color: T.text2, fontSize: 11 }, splitLine: { show: true, lineStyle: { color: T.grid } } },
    series,
  });
}
const clipErr = (e) => Math.max(-20, Math.min(20, e));
function raceShort(r) {
  const km = r.distance / 1000;
  const label = Math.abs(km - 42.195) < 1 ? t("Marathon") : Math.abs(km - 21.1) < 0.5 ? t("Half") : `${f.num(km, km < 10 ? 2 : 1)} km`;
  return `${label} ${hms(r.actual)}`;
}

// ---------------------------------------------------------------- speed-duration
function envSeries(points) {
  return (points || []).filter((p) => f.isNum(p.speed)).map((p) => [lg(p.duration), paceOf(p.speed)]);
}

// envelope windows, keyed as the backend sends them (/api/profile/curves)
const WIN_LABEL = { "90 j": t("Last 90 days"), "1 an": t("Last 12 months"), Tout: t("All-time") };

export function sdNumbersCard(cv, pr) {
  if (!cv) return card({ title: t("Benchmarks"), body: empty(t("No curve")) });
  const at = (pts, d) => (pts || []).find((p) => p.duration === d)?.speed;
  const all = cv.envelopes["Tout"], d90 = cv.envelopes["90 j"];
  const src = Object.fromEntries((cv.sources || []).map((x) => [x.duration, x]));
  const rows = [[60, "1 min"], [300, "5 min"], [1200, "20 min"], [3600, "1 h"]].map(([d, l]) => {
    const a = at(all, d), b = at(d90, d);
    const diff = f.isNum(a) && f.isNum(b) ? paceOf(b) - paceOf(a) : null;
    const s0 = src[d];
    return `<tr><td>${l}</td><td class="r"><b>${f.isNum(a) ? f.paceSec(paceOf(a)) : "–"}</b>${s0 ? `<div class="muted small">${f.dateShort(s0.date)} ${s0.date.slice(0, 4)}</div>` : ""}</td>
      <td class="r">${f.isNum(b) ? f.paceSec(paceOf(b)) : "–"}</td>
      <td class="r muted">${diff == null ? "" : Math.abs(diff) < 1 ? "=" : `${diff > 0 ? "+" : "−"}${Math.round(Math.abs(diff))} s`}</td></tr>`;
  }).join("");
  const cs = cv.cs;
  return card({
    title: t("Benchmarks"), sub: t("Best pace held (min/km) · your record vs your last 90 days"),
    body: `
      <div class="table-wrap"><table class="data pf-sdtable"><thead><tr><th>${t("Duration")}</th><th class="r">${t("Record")}</th><th class="r">${t("90 d")}</th><th class="r">${t("gap")}</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${cs ? `<div class="pf-cs">
        <div><div class="muted small">${t("Critical speed (90 d)")}</div><div class="pf-big">${f.paceSec(1000 / cs.cs)}<small>/km</small></div></div>
        <div><div class="muted small">${t("D′ reserve")}</div><div class="pf-big">${f.num(cs.d_prime)}<small> m</small></div></div>
      </div>
      <p class="pf-note">${t("Critical speed only holds if the curve contains genuine all-out efforts of 3 to 20 min: without a recent race it underestimates your level (it's the lowest-weighted model in the backtest).")}</p>` : ""}`,
  });
}

export function drawSpeedDuration(cv) {
  const wins = [["90 j", T.seq[2], 1.5], ["1 an", T.seq[5], 2], ["Tout", T.seq[8], 2.5]];
  const RACES = t("Races"), RECORDS = t("Records");
  const series = wins.map(([k, col, w]) => ({
    name: WIN_LABEL[k],
    type: "line", data: envSeries(cv.envelopes[k]), color: col, smooth: 0.25,
    lineStyle: { width: w, color: col }, symbol: "circle", symbolSize: 5, showSymbol: false,
  }));
  if (cv.cs) {
    const pts = [];
    for (let secs = 120; secs <= 1200; secs *= 1.15) pts.push([lg(secs), paceOf(cv.cs.cs + cv.cs.d_prime / secs)]);
    series.push({ name: t("Critical speed model"), type: "line", data: pts, color: T.text3, showSymbol: false, lineStyle: { width: 1.5, type: [6, 4], color: T.text3 } });
  }
  const races = (cv.races || []).filter((r) => r.elapsed_time > 0);
  series.push({
    name: RACES, type: "scatter", symbolSize: 8, z: 5, color: T.text3,
    itemStyle: { color: "transparent", borderColor: T.text2, borderWidth: 1.5 },
    data: races.map((r) => ({ value: [lg(r.elapsed_time), r.elapsed_time / (r.distance / 1000)], r })),
  });
  // all-time records per distance, labelled selectively (neighbours like 800 m / 1 km stay tooltip-only)
  const LABELS = { "400m": "400 m", "1 mile": "1 mile", "5k": "5 km", "10k": "10 km", "Half-Marathon": t("Half"), "Marathon": t("Marathon") };
  const NICE = { ...LABELS, "1/2 mile": "800 m", "1k": "1 km", "2 mile": "2 miles", "15k": "15 km", "10 mile": "10 miles", "20k": "20 km", "30k": "30 km" };
  const recs = (cv.records || []).filter((r) => r.time >= 15 && r.time <= 7200);
  series.push({
    name: RECORDS, type: "scatter", symbolSize: 11, z: 6, color: T.accent,
    itemStyle: { color: T.accent, borderColor: T.surface, borderWidth: 2 },
    label: { show: true, position: "top", distance: 6, color: T.text1, fontSize: 11, fontWeight: 600,
             formatter: (p) => (LABELS[p.data.rec.name] ? `${LABELS[p.data.rec.name]} ${hms(p.data.rec.time)}` : "") },
    labelLayout: { hideOverlap: true },
    data: recs.map((r) => ({ value: [lg(r.time), r.time / (r.distance / 1000)], rec: { ...r, label: NICE[r.name] || r.name } })),
  });
  document.getElementById("pf-sd-legend").innerHTML = wins.map(([k, col]) => `<span><i class="line" style="background:${col}"></i>${WIN_LABEL[k]}</span>`).join("")
    + (cv.cs ? `<span><i class="line pf-dashkey"></i>${t("Critical speed model (2–7 min)")}</span>` : "")
    + `<span><i class="pf-key dot" style="background:${T.accent}"></i>${t("Records by distance")}</span>`
    + `<span><i class="pf-key dot pf-ring"></i>${t("Official races")}</span>`;
  const allPaces = series.flatMap((s) => s.data.filter((d) => (Array.isArray(d) ? d[0] : d.value[0]) <= lg(3600))
    .map((d) => (Array.isArray(d) ? d[1] : d.value[1]))).filter(f.isNum);
  const sdChart = chart("#pf-sd", {
    animation: false,
    grid: { left: 54, right: 20, top: 14, bottom: 30 },
    tooltip: {
      trigger: "axis", axisPointer: { type: "line" },
      formatter: (ps) => {
        const rc = ps.find((p) => p.seriesName === RECORDS);
        if (rc && rc.data?.rec) {
          const r = rc.data.rec;
          return ttTitle(t("{name} record · {date}", { name: f.esc(r.label), date: f.dateLong(r.date) })) + `<div class="tt-row"><span class="tt-val">${hms(r.time)}</span><span>${f.paceSec(r.time / (r.distance / 1000))}/km</span></div>`
            + `<div class="tt-row"><span>${f.esc(r.activity_name || "")}</span></div><div class="tt-row muted">${t("click to open the session")}</div>`;
        }
        const sc = ps.find((p) => p.seriesName === RACES);
        if (sc && sc.data?.r) {
          const r = sc.data.r;
          return ttTitle(`${f.dateLong(r.date)}`) + `<div class="tt-row"><span class="tt-val">${hms(r.elapsed_time)}</span><span>${f.esc(r.name)} · ${f.num(r.distance / 1000, 2)} km</span></div>`
            + `<div class="tt-row"><span class="tt-val">${f.paceSec(r.elapsed_time / (r.distance / 1000))}/km</span><span>${t("average pace")}</span></div>`;
        }
        const dur = Math.exp(ps[0].axisValue);
        const near = (cv.sources || []).reduce((b, x) => (!b || Math.abs(Math.log(x.duration / dur)) < Math.abs(Math.log(b.duration / dur)) ? x : b), null);
        return ttTitle(durFromLog(ps[0].axisValue)) + ps.filter((p) => ![RACES, RECORDS].includes(p.seriesName) && f.isNum(p.value?.[1]))
          .map((p) => ttRow(p.color, `${f.paceSec(p.value[1])}/km`, p.seriesName.toLowerCase())).join("")
          + (near ? `<div class="tt-row muted">${t("record: {name} · {date}", { name: f.esc(near.name || ""), date: `${f.dateShort(near.date)} ${near.date.slice(0, 4)}` })}</div>` : "");
      },
    },
    xAxis: {
      type: "value", min: lg(15), max: lg(7200),
      axisLabel: { customValues: LOG_TICKS.map(lg), formatter: (v) => durFromLog(v), color: T.text3 },
      axisTick: { show: false }, splitLine: { show: false },
    },
    yAxis: paceAxis(allPaces),
    series: series.map((s) => ({ ...s, clip: true })),
  });
  sdChart?.on("click", (p) => {
    const id = p.data?.rec?.activity_id || p.data?.r?.id;
    if (id) location.hash = `#/activity/${id}`;
  });
}

// ---------------------------------------------------------------- durability
export function drawDurability(cv) {
  const fresh = cv.envelopes["1 an"] || [];
  const f60 = cv.fatigued["3600"] || [], f90 = cv.fatigued["5400"] || [];
  const defs = [[t("Fresh (from the start)"), fresh, T.seq[8], 2.5], [t("After {n} min", { n: 60 }), f60, T.seq[5], 2], [t("After {n} min", { n: 90 }), f90, T.seq[2], 2]];
  document.getElementById("pf-dur-legend").innerHTML = defs.map(([n, , c]) => `<span><i class="line" style="background:${c}"></i>${n}</span>`).join("");
  const maxDur = 3600;
  const series = defs.map(([n, pts, c, w]) => ({
    name: n, type: "line", smooth: 0.25, showSymbol: false, color: c, lineStyle: { width: w, color: c },
    data: envSeries(pts.filter((p) => p.duration <= maxDur)),
  }));
  const allPaces = series.flatMap((s) => s.data.map((d) => d[1])).filter(f.isNum);
  if (!allPaces.length) return;
  chart("#pf-dur", {
    animation: false,
    grid: { left: 54, right: 16, top: 12, bottom: 30 },
    tooltip: {
      trigger: "axis",
      formatter: (ps) => ttTitle(durFromLog(ps[0].axisValue)) + ps.filter((p) => f.isNum(p.value?.[1])).map((p) => ttRow(p.color, `${f.paceSec(p.value[1])}/km`, p.seriesName.toLowerCase())).join(""),
    },
    xAxis: { type: "value", min: lg(15), max: lg(maxDur), axisLabel: { customValues: [30, 60, 300, 1200, 3600].map(lg), formatter: (v) => durFromLog(v), color: T.text3 }, axisTick: { show: false }, splitLine: { show: false } },
    yAxis: paceAxis(allPaces),
    series,
  });
  const di = (arr, d) => arr.find((p) => p.duration === d)?.di;
  const tiles = [[300, "5 min"], [1200, "20 min"]].map(([d, l]) => {
    const a = di(f60, d), b = di(f90, d);
    return `<div class="pf-ditile"><div class="muted small">${t("What you keep over {dur}", { dur: l })}</div>
      <div class="pf-dirow"><span class="pf-big">${f.isNum(a) ? f.num(a * 100) : "–"}<small> %</small></span><span class="muted">${t("after {n} min", { n: 60 })}</span></div>
      <div class="pf-dirow"><span class="pf-big">${f.isNum(b) ? f.num(b * 100) : "–"}<small> %</small></span><span class="muted">${t("after {n} min", { n: 90 })}</span></div></div>`;
  }).join("");
  document.getElementById("pf-di").innerHTML = tiles + `<p class="pf-note">${t("Durability index = best speed held after X minutes ÷ best fresh speed, over 12 months. It depends on your sessions: a fartlek or a fast finish to a long run pushes it up.")}</p>`;
}

function rollingMedian(vals, k) {
  return vals.map((_, i) => {
    const w = vals.slice(Math.max(0, i - k + 1), i + 1).filter(f.isNum).sort((a, b) => a - b);
    if (w.length < Math.min(4, k)) return null;
    const m = Math.floor(w.length / 2);
    return w.length % 2 ? w[m] : (w[m - 1] + w[m]) / 2;
  });
}

export function drawDrift(cv, which) {
  const runs = (cv.long_runs || []).filter((r) => f.isNum(which === "hr" ? r.drift_hr : r.drift_gct));
  const node = document.getElementById("pf-drift");
  if (!runs.length) { node.innerHTML = empty(t("No long run to analyse")); return; }
  const val = (r) => (which === "hr" ? r.drift_hr : r.drift_gct);
  const unit = which === "hr" ? "bpm/h" : "ms/h";
  const vals = runs.map(val);
  const sorted = [...vals].sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.03)], hi = sorted[Math.ceil(sorted.length * 0.97) - 1];
  const pad = (hi - lo) * 0.12 || 1;
  const med = rollingMedian(vals, 9);
  const existing = echarts.getInstanceByDom(node);
  const opt = {
    animation: false,
    grid: { left: 46, right: 14, top: 14, bottom: 28 },
    tooltip: {
      trigger: "item",
      formatter: (p) => {
        if (p.seriesType === "line") return ttTitle(f.dateShort(p.value[0])) + ttRow(T.text2, `${f.signed(p.value[1], 1)} ${unit}`, t("rolling median"));
        const r = p.data.r;
        return ttTitle(`${f.dateLong(r.date)} · ${f.esc(r.name || "")}`) + ttRow(T.seq[6], `${f.signed(val(r), 1)} ${unit}`, which === "hr" ? t("cardiac drift") : t("ground contact drift"), true)
          + `<div class="tt-row"><span class="tt-val">${f.hm(r.moving_time)}</span><span>${t("{km} km · HR {hr}", { km: f.km(r.distance), hr: f.num(r.avg_hr) })}</span></div>`;
      },
    },
    xAxis: { type: "time", axisLabel: { formatter: (v) => f.monthShort(new Date(v)) + " " + String(new Date(v).getFullYear()).slice(2), hideOverlap: true } },
    yAxis: { type: "value", min: Math.floor((lo - pad) / 5) * 5, max: Math.ceil((hi + pad) / 5) * 5, interval: 5, axisLabel: { formatter: (v) => `${v > 0 ? "+" : ""}${v}` }, name: unit, nameTextStyle: { color: T.text3, fontSize: 11, padding: [0, 0, 0, 20] } },
    series: [
      {
        type: "scatter", z: 3,
        symbolSize: (v, p) => 6 + Math.min(8, (p.data.r.moving_time || 0) / 1200),
        itemStyle: { color: T.seq[6], opacity: 0.75, borderColor: T.surface, borderWidth: 1 },
        data: runs.map((r) => ({ value: [r.date, clipTo(val(r), lo - pad, hi + pad)], r })),
        markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: T.text3, width: 1, type: "solid" }, data: [{ yAxis: 0 }] },
      },
      { type: "line", data: runs.map((r, i) => [r.date, med[i]]), showSymbol: false, connectNulls: true, lineStyle: { width: 2, color: T.text2 }, z: 4 },
    ],
  };
  const c = existing ? (existing.setOption(opt, true), existing) : chart(node, opt);
  c.off("click");
  c.on("click", (p) => { if (p.data?.r) location.hash = `#/activity/${p.data.r.id}`; });
  const recent = runs.filter((r) => r.date >= f.isoDate(f.addDays(f.today(), -90)));
  const recentMed = rollingMedian(recent.map(val), recent.length).pop();
  const note = { value: `${f.signed(recentMed, 1)} ${unit}`, runs: tn(recent.length, "{n} long run", "{n} long runs") };
  document.getElementById("pf-drift-note").innerHTML = recent.length
    ? (which === "hr"
      ? t("Median over the last 90 days: <b>{value}</b> across {runs} — above +4 bpm/h, your HR climbs clearly at constant pace towards the end of the run (hydration, heat, glycogen or not enough long-run volume).", note)
      : t("Median over the last 90 days: <b>{value}</b> across {runs} — a ground contact time that lengthens at the same pace signals muscle fatigue (a collapsing stride).", note))
    : "";
}
const clipTo = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------------------------------------------------------------- engine
function drawEngineFamily(en) {
  const months = (en.monthly || []).slice(-12);
  if (!months.length) { document.getElementById("pf-engine").innerHTML = empty(t("Not enough steady windows")); return; }
  const ramp = T.seq.slice(1, 10);
  const colorOf = (i) => ramp[Math.round((i / Math.max(1, months.length - 1)) * (ramp.length - 1))];
  const series = months.map((m, i) => {
    const last = i === months.length - 1;
    const p1 = [m.hr_lo, paceOf(m.a + m.b * m.hr_lo)], p2 = [m.hr_hi, paceOf(m.a + m.b * m.hr_hi)];
    return {
      name: m.month, type: "line", data: [p1, p2], showSymbol: last, symbolSize: 7, z: last ? 6 : 3,
      lineStyle: { width: last ? 3.5 : 1.6, color: colorOf(i), opacity: last ? 1 : 0.85 }, itemStyle: { color: colorOf(i) },
      endLabel: last ? { show: true, formatter: () => monthName(m.month), color: T.text1, fontSize: 11 } : undefined,
      emphasis: { focus: "series", lineStyle: { width: 3.5 } }, m,
    };
  });
  const samples = (en.samples || []).filter((s) => f.isNum(s[0]) && f.isNum(s[1]));
  series.unshift({ name: t("Steady windows (42 d)"), type: "scatter", symbolSize: 4, z: 1, silent: true, itemStyle: { color: T.text3, opacity: 0.35 }, data: samples.map((s) => [s[0], paceOf(s[1])]) });
  const paces = series.flatMap((s) => s.data.map((d) => d[1])).filter(f.isNum).sort((a, b) => a - b);
  const pLo = paces[Math.floor(paces.length * 0.02)], pHi = paces[Math.ceil(paces.length * 0.98) - 1];
  document.getElementById("pf-eng-legend").innerHTML =
    `<span class="pf-ramp">${ramp.map((c) => `<i style="background:${c}"></i>`).join("")}</span><span class="muted">${t("older → recent")}</span>`
    + `<span><i class="line" style="background:${ramp[ramp.length - 1]};height:3px"></i>${t("{month} (current month)", { month: monthName(months[months.length - 1].month) })}</span>`
    + `<span><i class="pf-key dot" style="background:${T.text3}"></i>${t("Steady windows from the last 42 days")}</span>`;
  chart("#pf-engine", {
    animation: false,
    grid: { left: 54, right: 70, top: 14, bottom: 36 },
    tooltip: {
      trigger: "item",
      formatter: (p) => {
        const m = series[p.seriesIndex]?.m;
        if (!m) return "";
        return ttTitle(monthName(m.month)) + [140, 150, 160, 170].filter((h) => h >= m.hr_lo - 3 && h <= m.hr_hi + 3)
          .map((h) => ttRow(p.color, `${f.paceSec(paceOf(m.a + m.b * h))}/km`, atHr(h))).join("") + `<div class="tt-row"><span>${tn(m.n, "{n} window", "{n} windows")}</span></div>`;
      },
    },
    xAxis: { type: "value", min: 115, max: 190, interval: 10, name: t("HR (bpm)"), nameLocation: "middle", nameGap: 24, nameTextStyle: { color: T.text3, fontSize: 11 }, splitLine: { lineStyle: { color: T.grid } } },
    yAxis: paceAxis([pLo, pHi]),
    series,
  });
}

function monthName(ym) {
  const [y, m] = ym.split("-").map(Number);
  return `${f.monthShort(new Date(y, m - 1, 1))} ${y}`;
}

export function drawEngineSeries(en) {
  const s = (en.series || []).filter((r) => f.isNum(r.v150) || f.isNum(r.v165));
  const tiles = document.getElementById("pf-eng-tiles");
  if (!s.length) { tiles.innerHTML = ""; document.getElementById("pf-engser").innerHTML = empty(t("Not enough data")); return; }
  const last = s[s.length - 1];
  const ref = s.filter((r) => r.date <= f.isoDate(f.addDays(f.parseDate(last.date), -91))).pop();
  const tile = (k, h) => {
    const p = paceOf(last[k]);
    const d = ref && f.isNum(ref[k]) ? p - paceOf(ref[k]) : null;
    return `<div class="pf-etile"><div class="muted small">${atHr(h)}</div><div class="pf-big">${f.paceSec(p)}<small>/km</small></div>
      <div class="pf-delta ${d == null ? "" : d < -0.5 ? "up" : d > 0.5 ? "down" : "flat"}">${d == null ? "" : `<span class="arr">${d < -0.5 ? "▲" : d > 0.5 ? "▼" : "■"}</span> ${t("{change} vs 3 months ago", { change: Math.abs(d) < 0.5 ? t("stable") : `${d < 0 ? "−" : "+"}${Math.round(Math.abs(d))} s/km` })}`}</div></div>`;
  };
  tiles.innerHTML = tile("v150", 150) + tile("v165", 165);
  const paces = s.flatMap((r) => [paceOf(r.v150), paceOf(r.v165)]).filter(f.isNum);
  chart("#pf-engser", {
    animation: false,
    grid: { left: 50, right: 12, top: 10, bottom: 26 },
    tooltip: { trigger: "axis", formatter: (ps) => ttTitle(t("week of {date}", { date: f.dateShort(ps[0].value[0]) })) + ps.filter((p) => f.isNum(p.value[1])).map((p) => ttRow(p.color, `${f.paceSec(p.value[1])}/km`, p.seriesName)).join("") },
    xAxis: { type: "time", axisLabel: { formatter: (v) => f.monthShort(new Date(v)) + " " + String(new Date(v).getFullYear()).slice(2), hideOverlap: true } },
    yAxis: paceAxis(paces),
    series: [
      { name: atHr(150), type: "line", showSymbol: false, data: s.map((r) => [r.date, paceOf(r.v150)]), lineStyle: { width: 2, color: T.seq[8] }, itemStyle: { color: T.seq[8] } },
      { name: atHr(165), type: "line", showSymbol: false, data: s.map((r) => [r.date, paceOf(r.v165)]), lineStyle: { width: 2, color: T.seq[4] }, itemStyle: { color: T.seq[4] } },
    ],
  });
}

function drawResiduals(en) {
  const r = (en.residuals || []).filter((x) => f.isNum(x.engine_resid));
  const node = document.getElementById("pf-resid");
  if (!r.length) { node.innerHTML = empty(t("No gap computed yet")); return; }
  const vals = r.map((x) => x.engine_resid);
  const ma = vals.map((_, i) => {
    const w = vals.slice(Math.max(0, i - 6), i + 1);
    return w.length >= 3 ? w.reduce((a, b) => a + b, 0) / w.length : null;
  });
  const lim = Math.min(20, Math.ceil(Math.max(...vals.map(Math.abs)) / 5) * 5);
  const c = chart(node, {
    animation: false,
    grid: { left: 40, right: 12, top: 12, bottom: 26 },
    tooltip: {
      trigger: "item",
      formatter: (p) => {
        if (p.seriesType === "line") return ttTitle(f.dateShort(p.value[0])) + ttRow(T.text2, `${f.signed(p.value[1], 1)} bpm`, t("7-session average"));
        const x = p.data.x;
        return ttTitle(`${f.dateLong(x.date)} · ${f.esc(x.name || "")}`) + ttRow(x.engine_resid >= 0 ? T.neg : T.pos, `${f.signed(x.engine_resid, 1)} bpm`, t("vs engine"), true)
          + `<div class="tt-row"><span>${t("{time} · click to open", { time: f.hm(x.moving_time) })}</span></div>`;
      },
    },
    xAxis: { type: "time", axisLabel: { formatter: (v) => f.monthShort(new Date(v)) + " " + String(new Date(v).getFullYear()).slice(2), hideOverlap: true } },
    yAxis: { type: "value", min: -lim, max: lim, axisLabel: { formatter: (v) => `${v > 0 ? "+" : ""}${v}` }, name: "bpm", nameTextStyle: { color: T.text3, fontSize: 11 } },
    series: [
      {
        type: "bar", barMaxWidth: 6, barMinWidth: 2,
        data: r.map((x) => ({
          value: [x.date, clipTo(x.engine_resid, -lim, lim)], x,
          itemStyle: { color: x.engine_resid >= 0 ? T.neg : T.pos, borderRadius: x.engine_resid >= 0 ? [2, 2, 0, 0] : [0, 0, 2, 2] },
        })),
      },
      { type: "line", data: r.map((x, i) => [x.date, ma[i]]), showSymbol: false, connectNulls: true, lineStyle: { width: 2, color: T.text2 }, z: 4 },
    ],
  });
  c.on("click", (p) => { if (p.data?.x) location.hash = `#/activity/${p.data.x.id}`; });
}
