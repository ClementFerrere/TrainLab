// Public edition — Athlete profile: runner type and abilities rated against runners in
// general (backend/analytics/card.py), predictions, speed–duration curve, durability.
// Same charts as the full app, without the model internals: how each rating is computed
// stays out of the page.
import { api } from "../api.js";
import { t, tn } from "../i18n.js";
import { T, ttRow, ttTitle } from "../theme.js";
import { card, chart, empty, status } from "../ui.js";
import { predictionsCard, sdNumbersCard, drawSpeedDuration, drawDurability } from "../pages/profile.js";
import * as f from "../fmt.js";
import { source } from "./site.js";
import { openCard } from "./share.js";

const section = (title, sub = "") => `<div class="pf-section"><h3>${title}</h3>${sub ? `<span>${sub}</span>` : ""}</div>`;

const AXES = {
  speed: t("Speed"), endurance: t("Endurance"), durability: t("Resilience"),
  engine: t("Engine"), volume: t("Volume"), recovery: t("Recovery"),
};
const TYPES = {
  rocket: [t("Rocket"), t("Explosive: the shorter and faster the effort, the better you shine.")],
  diesel: [t("Diesel"), t("The longer it lasts, the better you hold.")],
  rock: [t("Rock"), t("When the others fade, you hold steady.")],
  engine: [t("Big engine"), t("A big aerobic engine: you have the talent.")],
  machine: [t("Machine"), t("Week after week, you stack the kilometres.")],
  phoenix: [t("Phoenix"), t("You recover fast: ready to go again before the others.")],
  gazelle: [t("Gazelle"), t("Fast and smooth over every distance: running comes naturally to you.")],
  allrounder: [t("All-rounder"), t("No weak spot: all your abilities at the same level.")],
};
const tier = (v) => (v >= 90 ? ["good", t("elite")] : v >= 75 ? ["good", t("very good")] : v >= 60 ? ["neutral", t("good")]
  : v >= 40 ? ["neutral", t("average")] : ["warning", t("to build")]);

export async function render(view) {
  const [rc, pr, cv] = await Promise.allSettled([
    api.get("/api/profile/card", { ttl: 60000 }),
    api.get("/api/profile/predictions", { ttl: 60000 }),
    api.get("/api/profile/curves", { ttl: 60000 }),
  ]).then((rs) => rs.map((r) => (r.status === "fulfilled" ? r.value : null)));

  const hasCard = rc && rc.axes?.some((a) => a.rating != null);
  const hasPred = pr && pr.distances && Object.keys(pr.distances).length;
  if (!hasCard && !hasPred) {
    view.innerHTML = card({ body: empty(t("Not enough data yet"), t("Your profile is built from the second-by-second data of your runs: it needs a few weeks of sessions.")) });
    return;
  }
  // the public page shows no goals and no critical-speed model
  const curves = cv ? { ...cv, cs: null, races: plausibleRaces(cv) } : null;

  view.innerHTML = `
    ${section(t("Runner type"), t("Six abilities rated out of 100 against runners in general"))}
    <div class="grid">
      <div class="span-12">${typeCard(rc)}</div>
      <div class="span-12"><div class="pc-axes">${(rc?.axes || []).map(axisTile).join("")}</div>
        <p class="pf-note pc-note">${t("Ratings are estimates: your sessions compared with a model of regular runners who train with a GPS watch. 50 = the middle of that group, 90 = better than 9 runners in 10.")}</p></div>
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

  if (hasCard) drawTypeRadar(rc);
  view.querySelector("#pc-share")?.addEventListener("click", (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    openCard(shareData(rc)).finally(() => { btn.disabled = false; });
  });
  if (curves) { drawSpeedDuration(curves); drawDurability(curves); drawDriftByMonth(curves.long_runs || []); }
}

// ---------------------------------------------------------------- runner type
const delta = (now, past) => {
  if (!f.isNum(now) || !f.isNum(past)) return "";
  const d = now - past;
  const dir = d >= 1 ? "up" : d <= -1 ? "down" : "flat";
  return `<span class="pf-delta ${dir}"><span class="arr">${dir === "up" ? "▲" : dir === "down" ? "▼" : "■"}</span> ${t("{delta} pts in 6 months", { delta: f.signed(d) })}</span>`;
};

function typeCard(rc) {
  const ty = rc?.type;
  const [name, tag] = ty ? TYPES[ty.key] || [ty.key, ""] : [t("Not yet"), t("Your type appears once three abilities can be rated.")];
  return card({
    cls: "glow pc-hero",
    body: `<div class="pc-hero-grid">
      <div class="pc-type">
        <div class="eyebrow">${t("Your runner type")}</div>
        <div class="pc-name">${f.esc(name)}</div>
        <p class="pc-tag">${f.esc(tag)}</p>
        ${ty ? `<div class="pc-sw">${t("strength: <b>{strength}</b> · to work on: <b>{weakness}</b>", { strength: AXES[ty.strength], weakness: AXES[ty.weakness] })}</div>` : ""}
        ${ty ? shareButtons() : ""}
        <div class="pc-all"><span class="pc-all-l">${t("The 8 runner types")}</span>${Object.entries(TYPES).map(([k, [n]]) => `<span class="pc-chip${k === ty?.key ? " on" : ""}">${f.esc(n)}</span>`).join("")}</div>
      </div>
      <div class="pc-ovr">
        <div class="pc-ovr-n">${f.isNum(rc?.overall) ? rc.overall : "–"}</div>
        <div class="pc-ovr-l">${t("overall rating")}</div>
        ${delta(rc?.overall, rc?.overall_6m)}
      </div>
      <div class="pc-radar">
        <div class="legend"><span><i style="background:${T.seq[6]}"></i>${t("Today")}</span><span><i class="line" style="background:${T.text3}"></i>${t("6 months ago")}</span></div>
        <div id="pc-radar" class="chart" style="height:310px"></div>
      </div>
    </div>`,
  });
}

// your own data: share the card; the sample athlete: preview it, and the way to get yours
function shareButtons() {
  const icon = '<svg viewBox="0 0 24 24"><path d="M12 15V4M7 9l5-5 5 5"/><path d="M5 13v6a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-6"/></svg>';
  return source() === "mine"
    ? `<div class="pc-share-row"><button class="btn primary" id="pc-share">${icon}${t("Share my card")}</button></div>`
    : `<div class="pc-share-row"><a class="btn primary" href="#/yours" data-count="cta-card-yours" data-count-title="Runner card: get my own">${t("Get YOUR runner card")}</a>
        <button class="btn" id="pc-share">${t("See the card")}</button></div>`;
}

function shareData(rc) {
  const ty = rc.type;
  const [name, tag] = TYPES[ty.key] || [ty.key, ""];
  return {
    sample: source() !== "mine", name, tag, overall: rc.overall,
    strength: AXES[ty.strength], weakness: AXES[ty.weakness],
    axes: rc.axes.map((a) => ({ label: AXES[a.key], rating: f.isNum(a.rating) ? a.rating : null })),
  };
}

function axisTile(a) {
  const v = a.rating, past = a.rating_6m;
  const foot = f.isNum(v)
    ? `${status(...tier(v))}${delta(v, past)}`
    : `<span class="muted small">${a.key === "recovery" ? t("Comes with the full Garmin export") : t("Not enough data yet")}</span>`;
  return `
    <div class="pf-axis pc-axis">
      <div class="pf-axis-head"><span class="pf-axis-name">${AXES[a.key]}</span><span class="pf-score">${f.isNum(v) ? v : "–"}<small>/100</small></span></div>
      <div class="pf-scorebar"><i style="width:${f.isNum(v) ? v : 0}%"></i>${f.isNum(past) ? `<b style="left:${past}%" data-tip="${f.esc(t("<b>{score}</b> 6 months ago", { score: past }))}"></b>` : ""}</div>
      <div class="pc-foot">${foot}</div>
    </div>`;
}

function drawTypeRadar(rc) {
  const axes = rc.axes.filter((a) => f.isNum(a.rating));
  if (axes.length < 3) { document.getElementById("pc-radar").innerHTML = ""; return; }
  chart("#pc-radar", {
    animation: false,
    tooltip: {
      trigger: "item",
      formatter: (p) => ttTitle(p.name) + axes.map((a, i) => `<div class="tt-row"><span class="tt-val">${f.isNum(p.value[i]) ? f.num(p.value[i]) : "–"}</span><span>${AXES[a.key]}</span></div>`).join(""),
    },
    radar: {
      center: ["50%", "52%"], radius: "60%", startAngle: 90, splitNumber: 4, shape: "polygon",
      indicator: axes.map((a) => ({ name: `${AXES[a.key]}\n${a.rating}`, max: 100, min: 0 })),
      axisName: { color: T.text2, fontSize: 12, lineHeight: 16 },
      splitLine: { lineStyle: { color: T.grid } },
      splitArea: { areaStyle: { color: ["rgba(255,255,255,0.012)", "rgba(255,255,255,0.03)"] } },
      axisLine: { lineStyle: { color: T.grid } },
    },
    series: [{
      type: "radar", symbol: "circle", symbolSize: 7,
      data: [
        { name: t("6 months ago"), value: axes.map((a) => a.rating_6m ?? 0), lineStyle: { color: T.text3, width: 1.5 }, itemStyle: { color: T.text3 }, areaStyle: { opacity: 0 } },
        { name: t("Today"), value: axes.map((a) => a.rating), lineStyle: { color: T.seq[6], width: 2 }, itemStyle: { color: T.seq[6], borderColor: T.surface, borderWidth: 2 }, areaStyle: { color: T.seq[5], opacity: 0.22 } },
      ],
    }],
  });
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
