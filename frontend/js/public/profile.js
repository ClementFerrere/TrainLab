// Public edition — Athlete profile: Runner Matrix, predictions, speed–duration curve,
// durability. Same charts as the full app, without the model internals (backtest,
// leaderboard, critical speed, engine families).
import { api } from "../api.js";
import { t, tn } from "../i18n.js";
import { T, ttRow, ttTitle } from "../theme.js";
import { card, chart, empty, status } from "../ui.js";
import {
  radarCard, axisCard, drawRadar, drawSparks, predictionsCard, sdNumbersCard, drawSpeedDuration, drawDurability,
} from "../pages/profile.js";
import * as f from "../fmt.js";

const section = (title, sub = "") => `<div class="pf-section"><h3>${title}</h3>${sub ? `<span>${sub}</span>` : ""}</div>`;

export async function render(view) {
  const [mx, pr, cv] = await Promise.allSettled([
    api.get("/api/profile/matrix", { ttl: 60000 }),
    api.get("/api/profile/predictions", { ttl: 60000 }),
    api.get("/api/profile/curves", { ttl: 60000 }),
  ]).then((rs) => rs.map((r) => (r.status === "fulfilled" ? r.value : null)));

  const hasMatrix = mx && mx.axes?.some((a) => a.score != null);
  const hasPred = pr && pr.distances && Object.keys(pr.distances).length;
  if (!hasMatrix && !hasPred) {
    view.innerHTML = card({ body: empty(t("Not enough data yet"), t("Your profile is built from the second-by-second data of your runs: it needs a few weeks of sessions.")) });
    return;
  }
  // the public page shows no goals and no critical-speed model
  const curves = cv ? { ...cv, cs: null, races: plausibleRaces(cv) } : null;

  view.innerHTML = `
    ${section(t("Runner Matrix"), t("Six abilities scored out of 100 · 100 = your best level since your data began"))}
    <div class="grid">
      <div class="span-5">${radarCard(mx)}</div>
      <div class="span-7"><div class="pf-axes">${(mx?.axes || []).map((a) => axisCard(a, mx.history || [])).join("")}</div></div>
    </div>

    ${section(t("Predictions"), t("What you could run today · five models, trusted according to how well they predicted your own races"))}
    <div class="grid">
      <div class="span-12">${hasPred ? predictionsCard(pr, { simple: true }) : card({ title: t("Predictions"), body: empty(t("No prediction yet")) })}</div>
    </div>

    ${section(t("Speed–duration curve"), t("Your best pace for every effort length, from 30 seconds to 2 hours"))}
    <div class="grid">
      <div class="span-8">${card({ title: t("Best paces by duration"), sub: t("The higher the curve, the faster you are · dots = your records (click = session)"), body: `<div class="legend" id="pf-sd-legend"></div><div id="pf-sd" class="chart" style="height:330px"></div>` })}</div>
      <div class="span-4">${sdNumbersCard(curves, pr)}</div>
    </div>

    ${section(t("Durability"), t("How much speed you keep once fatigue sets in — what decides the end of a marathon"))}
    <div class="grid">
      <div class="span-6">${card({ title: t("Fresh vs fatigued"), sub: t("Your best paces from the start, after 60 min and after 90 min of running (12 months)"), body: `<div class="legend" id="pf-dur-legend"></div><div id="pf-dur" class="chart" style="height:250px"></div><div class="pf-di" id="pf-di"></div>` })}</div>
      <div class="span-6">${card({ title: t("Heart-rate drift on long runs"), sub: t("How much your heart rate climbs per hour at a constant pace · lower = more durable"), body: `<div id="pp-drift-head"></div><div id="pp-drift" class="chart" style="height:230px"></div><p class="pf-note">${t("On a long run at a steady pace, your heart rate creeps up as you tire, heat up or run low on fuel. The smaller the drift, the better your endurance holds.")}</p>` })}</div>
    </div>`;

  if (hasMatrix) drawRadar(mx);
  drawSparks(mx);
  if (curves) { drawSpeedDuration(curves); drawDurability(curves); drawDriftByMonth(curves.long_runs || []); }
}

// Races far off the flat-ground curve (trail, vertical km) would squash the chart.
function plausibleRaces(cv) {
  const env = (cv.envelopes?.Tout || []).filter((p) => f.isNum(p.speed));
  return (cv.races || []).filter((r) => {
    if (!(r.elapsed_time > 0 && r.distance > 0)) return false;
    const near = env.reduce((b, p) => (!b || Math.abs(Math.log(p.duration / r.elapsed_time)) < Math.abs(Math.log(b.duration / r.elapsed_time)) ? p : b), null);
    return !near || (r.distance / r.elapsed_time) >= near.speed * 0.8;
  });
}

// Heart-rate drift, month by month (median of the long runs of each month).
const driftState = (v) => (v < 2 ? ["good", t("very durable")] : v <= 4 ? ["neutral", t("normal")] : ["warning", t("drifting")]);

function drawDriftByMonth(longRuns) {
  const runs = longRuns.filter((r) => f.isNum(r.drift_hr));
  const node = document.getElementById("pp-drift");
  if (runs.length < 3) { node.innerHTML = empty(t("No long run to analyse")); return; }
  const median = (a) => { const v = [...a].sort((x, y) => x - y); const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const from = f.isoDate(f.addDays(f.today(), -540)).slice(0, 7);
  const months = [...new Set(runs.map((r) => r.date.slice(0, 7)))].filter((m) => m >= from).sort();
  const rows = months.map((m) => { const v = runs.filter((r) => r.date.startsWith(m)).map((r) => r.drift_hr); return { m, v: median(v), n: v.length }; });
  const recent = runs.filter((r) => r.date >= f.isoDate(f.addDays(f.today(), -90))).map((r) => r.drift_hr);
  if (recent.length) {
    const v = median(recent);
    const [lvl, word] = driftState(v);
    document.getElementById("pp-drift-head").innerHTML = `<div class="hero-row"><div class="hero-num sm">${f.signed(v, 1)}<span class="hero-unit">${t("bpm per hour")}</span></div>${status(lvl, word)}</div>
      <div class="muted small" style="margin-bottom:6px">${t("Median of your last 90 days ({runs})", { runs: tn(recent.length, "{n} long run", "{n} long runs") })}</div>`;
  }
  const color = (v) => (v < 2 ? T.good : v <= 4 ? T.seq[5] : T.warning);
  const label = (m) => { const [y, mo] = m.split("-").map(Number); return `${f.monthShort(new Date(y, mo - 1, 1))} ${String(y).slice(2)}`; };
  chart(node, {
    animation: false,
    grid: { left: 34, right: 8, top: 14, bottom: 26 },
    tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, formatter: (ps) => { const r = rows[ps[0].dataIndex]; return ttTitle(label(r.m)) + ttRow(color(r.v), `${f.signed(r.v, 1)} bpm/h`, tn(r.n, "{n} long run", "{n} long runs"), true); } },
    xAxis: { type: "category", data: rows.map((r) => label(r.m)), axisLabel: { hideOverlap: true } },
    yAxis: { type: "value", splitNumber: 3, axisLabel: { formatter: (v) => (v > 0 ? `+${v}` : `${v}`) } },
    series: [{
      type: "bar", barMaxWidth: 18,
      data: rows.map((r) => ({ value: r.v, itemStyle: { color: color(r.v), borderRadius: r.v >= 0 ? [3, 3, 0, 0] : [0, 0, 3, 3] } })),
      markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: T.axis, type: "solid" }, data: [{ yAxis: 0 }] },
    }],
  });
}
