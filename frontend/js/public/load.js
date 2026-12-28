// Public edition — Load & progress: fitness/fatigue/form, injury risk (two checks: the
// acute:chronic weekly load ratio, and each run vs the longest of the previous 30 days)
// and aerobic efficiency told as "your pace at a given heart rate".
import { api } from "../api.js";
import { t } from "../i18n.js";
import { T, ttRow, ttTitle } from "../theme.js";
import { card, chart, stat, status, empty, seg, onSeg, formState, acwrState } from "../ui.js";
import { pmcOption, collectRaces } from "../pages/load.js";
import { drawEngineSeries } from "../pages/profile.js";
import * as f from "../fmt.js";

const RANGES = [["3m", t("3 months")], ["6m", t("6 months")], ["1y", t("1 year")], ["all", t("All")]];
const RANGE_DAYS = { "3m": 92, "6m": 183, "1y": 366, all: null };
const STORE = "pub.load.range";
const section = (title, sub = "") => `<div class="ld-section"><h3>${title}</h3>${sub ? `<span>${sub}</span>` : ""}</div>`;
const paceOf = (v) => (f.isNum(v) && v > 0 ? 1000 / v : null);

export async function render(view) {
  const [rows, perf, en, acts] = await Promise.all([
    api.get("/api/load", { ttl: 30000 }),
    api.get("/api/performance", { ttl: 30000 }).catch(() => ({})),
    api.get("/api/profile/engine", { ttl: 60000 }).catch(() => null),
    api.get(runsUrl(), { ttl: 30000 }).catch(() => []),
  ]);
  if (!rows.length) {
    view.innerHTML = card({ body: empty(t("No load to show yet"), t("Your analysis appears here as soon as your sessions are imported.")) });
    return;
  }
  const last = rows[rows.length - 1];
  const races = collectRaces(perf.progression || {});
  let range = "1y";
  try { range = localStorage.getItem(STORE) || "1y"; } catch { /* storage blocked */ }
  const [flvl, flabel] = formState(last.tsb);
  const long = longRunCheck(acts);

  view.innerHTML = `<div class="ld-page">
    <div class="filters">${seg("range", RANGES, range)}</div>

    ${section(t("Fitness & form"), t("Fitness = your load over 6 weeks · fatigue = over 1 week · form = the difference"))}
    <div class="grid">
      <div class="span-12">${card({
        body: `<div class="stat-grid three">
          ${stat(t("Fitness"), f.num(last.ctl), "", t("{n} over 7 days", { n: f.signed(last.ramp, 1) }))}
          ${stat(t("Fatigue"), f.num(last.atl))}
          ${stat(t("Form"), f.signed(Math.round(last.tsb ?? 0)) || "0", "", status(flvl, flabel.split(" — ")[0]))}
        </div>
        <div class="chart" id="pl-pmc" style="height:480px"></div>`,
      })}</div>
    </div>

    ${section(t("Injury risk"), t("Two checks that complement each other: how much you run each week, and how far you go in one run"))}
    <div class="grid">
      <div class="span-4">${riskCard(rows)}</div>
      <div class="span-8">${card({ title: t("Load ratio, day by day"), sub: t("Last 7 days ÷ your usual load (last 4 weeks) · green band = sweet spot"), body: `<div class="chart" id="pl-acwr" style="height:300px"></div>` })}</div>
      <div class="span-4">${longRunCard(long)}</div>
      <div class="span-8">${card({ title: t("Each run vs your limit"), sub: t("Bars = your runs of the last 16 weeks · line = your longest run of the previous 30 days + 10 %"), body: `<div class="chart" id="pl-long" style="height:300px"></div>` })}</div>
    </div>

    ${section(t("Aerobic efficiency"), t("The same heart rate, a faster pace: the clearest sign that your engine is improving"))}
    <div class="grid">
      <div class="span-12">${efficiencyCard(en)}</div>
    </div></div>`;

  const pmc = chart("#pl-pmc", {});
  const acwr = chart("#pl-acwr", {});
  pmc?.on("click", (p) => { const id = p?.data?.id; if (id) location.hash = `#/activity/${id}`; });
  if (en && document.getElementById("pf-engser")) drawEngineSeries(en);  // not drawn while the card is empty
  drawLongRuns(long);

  const redraw = () => {
    const days = RANGE_DAYS[range];
    const from = days ? f.isoDate(f.addDays(f.parseDate(last.date), -days)) : null;
    const slice = from ? rows.filter((r) => r.date >= from) : rows;
    pmc.setOption(pmcOption(slice, races.filter((r) => !from || r.date >= from)), true);
    acwr.setOption(acwrOption(slice), true);
  };
  redraw();
  onSeg(view, "range", (v) => {
    range = v;
    try { localStorage.setItem(STORE, v); } catch { /* ignore */ }
    redraw();
  });
}

// ---------------------------------------------------------------- injury risk
const RISK = {
  good: [t("Low"), t("Your load is growing at a pace your body can follow.")],
  warning: [t("Low, but…"), t("You're training less than usual: fine for a rest week, but a sudden return to full load would be a spike.")],
  serious: [t("Rising"), t("Your last 7 days are well above your usual load: hold this level for a while before adding more.")],
  critical: [t("Too high"), t("Load spike: you did far more than usual this week. This is when injuries happen most often — ease off.")],
  neutral: ["—", ""],
};

export function riskCard(rows, { wide = false, long = null } = {}) {
  const last = [...rows].reverse().find((r) => f.isNum(r.acwr));
  if (!last) return card({ title: t("Injury risk today"), body: empty(t("Not enough history yet"), t("It needs 4 weeks of training.")) });
  const [lvl] = acwrState(last.acwr);
  const [word, text] = RISK[lvl];
  const year = rows.filter((r) => r.date > f.isoDate(f.addDays(f.parseDate(last.date), -365)));
  const spikes = year.filter((r) => r.acwr > 1.5).length;
  const pos = Math.max(0, Math.min(100, ((last.acwr - 0.4) / (2.0 - 0.4)) * 100));
  const zone = (a, b, cls) => `<span class="gz gz-${cls}" style="left:${((a - 0.4) / 1.6) * 100}%;width:${((b - a) / 1.6) * 100}%"></span>`;
  const gauge = `
      <div class="gauge">
        <div class="gauge-track">${zone(0.4, 0.8, "warning")}${zone(0.8, 1.3, "good")}${zone(1.3, 1.5, "serious")}${zone(1.5, 2.0, "critical")}</div>
        <div class="gauge-needle" style="left:${pos}%"></div>
        <div class="gauge-labels"><span style="left:12%">${t("too little")}</span><span style="left:40%">${t("sweet spot")}</span><span style="left:69%">${t("rising")}</span><span style="left:89%">${t("spike")}</span></div>
      </div>`;
  const kv = `
      <dl class="kv">
        <dt>${t("Load ratio (7 d ÷ 4 wk)")}</dt><dd><b>${f.num(last.acwr, 2)}</b></dd>
        <dt>${t("Spike days in the last 12 months")}</dt><dd><b>${f.num(spikes)}</b></dd>
        ${wide && long?.cap ? `<dt>${t("Next run (longest-run check)")}</dt><dd><b>${t("up to {km} km", { km: f.num(long.cap, 1) })}</b></dd>` : ""}
      </dl>`;
  const note = `<p class="pf-note">${t("A warning sign, not a diagnosis: injury risk rises when the ratio passes 1.5 (Gabbett, 2016).")}</p>`;
  if (wide) {
    return card({
      cls: `glow pl-risk pl-wide pl-${lvl}`,
      body: `<div class="pl-risk-grid">
        <div>
          <div class="eyebrow">${t("Injury risk today")}</div>
          <div class="hero-row"><div class="hero-num">${word}</div></div>
          <p class="pt-text">${text}</p>
          ${gauge}${kv}
        </div>
        <div>
          <div class="pl-risk-ct">${t("Your load ratio over the last 16 weeks")}</div>
          <div class="chart" id="pt-risk-chart" style="height:230px"></div>
          ${note}
        </div></div>`,
    });
  }
  return card({
    cls: `glow pl-risk pl-${lvl}`,
    body: `
      <div class="eyebrow">${t("Check 1 · weekly load")}</div>
      <div class="hero-row"><div class="hero-num">${word}</div></div>
      <p class="pt-text">${text}</p>
      ${gauge}${kv}
      ${note}`,
  });
}

// the wide card's trend: the ratio over the last 16 weeks, with its bands
export function drawRiskTrend(rows) {
  const node = document.getElementById("pt-risk-chart");
  const last = rows[rows.length - 1];
  if (!node || !last) return;
  const from = f.isoDate(f.addDays(f.parseDate(last.date), -112));
  const opt = acwrOption(rows.filter((r) => r.date >= from && f.isNum(r.acwr)));
  opt.grid = { left: 34, right: 70, top: 8, bottom: 24 };
  chart(node, opt);
}

function acwrOption(rows) {
  const dates = rows.map((r) => r.date);
  const band = (a, b, c, label, op = 0.12) => [{ yAxis: a, itemStyle: { color: c, opacity: op }, label: { show: true, position: "right", distance: 6, formatter: label, color: T.text3, fontSize: 10 } }, { yAxis: b }];
  return {
    animation: false,
    grid: { left: 40, right: 74, top: 12, bottom: 28 },
    tooltip: {
      trigger: "axis",
      formatter: (ps) => {
        const r = rows[ps[0].dataIndex];
        const [, label] = acwrState(r.acwr);
        return ttTitle(f.dateDay(r.date)) + ttRow(T.text1, f.num(r.acwr, 2), label.toLowerCase());
      },
    },
    xAxis: { type: "category", data: dates, axisLabel: { formatter: (v) => f.dateShort(v), hideOverlap: true } },
    yAxis: { type: "value", min: 0.4, max: (v) => Math.max(2, Math.ceil(v.max * 2) / 2), interval: 0.4 },
    series: [{
      type: "line", data: rows.map((r) => r.acwr), color: T.text1, lineStyle: { width: 1.6 }, showSymbol: false,
      markArea: { silent: true, data: [band(0, 0.8, T.warning, t("too little"), 0.06), band(0.8, 1.3, T.good, t("sweet spot"), 0.16), band(1.3, 1.5, T.serious, t("rising")), band(1.5, 4, T.critical, t("spike"))] },
    }],
  };
}

// ---------------------------------------------------------------- injury risk, check 2: single runs
// Frandsen et al., BJSM 2025 (5,205 runners with Garmin watches, 18 months, 588,071 sessions): a run more than
// 10 % longer than the longest run of the previous 30 days raised the rate of overuse injury (hazard ratios 1.64
// for +10-30 %, 1.52 for +30-100 %, 2.28 above +100 %); in the same study the weekly ratios did not.
const LONG = {
  ok: ["good", t("within range")],
  small: ["serious", t("small spike")],
  moderate: ["serious", t("spike")],
  large: ["critical", t("large spike")],
  none: ["neutral", t("no reference yet")],
};
export const longState = (cat) => LONG[cat] || LONG.none;
const catOf = (ratio) => (!f.isNum(ratio) ? "none" : ratio <= 1.1 ? "ok" : ratio <= 1.3 ? "small" : ratio <= 2 ? "moderate" : "large");
const dayMs = (iso) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
// "+10.3 %": one decimal near the 10 % threshold, so a spike never reads "+10 %"
export const pctOver = (ratio) => { const p = (ratio - 1) * 100; return `${f.signed(p, Math.abs(p) < 20 ? 1 : 0)} %`; };
const DAY = 864e5;

// the runs of the last 13 months (a year of spikes + the 30 days before the first one)
export const runsUrl = () => `/api/activities?sport=run&start=${f.isoDate(f.addDays(f.today(), -400))}&limit=5000`;

export function longRunCheck(acts, todayIso = f.isoDate(f.today())) {
  const runs = (acts || []).filter((a) => a.sport === "run" && f.isNum(a.distance) && a.distance > 0)
    .map((a) => ({ id: a.id, date: a.date, at: a.start_local || a.date, km: a.distance / 1000 }))
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  if (!runs.length) return null;
  runs.forEach((r, i) => {   // each run vs the longest of the 30 days before it
    let ref = 0;
    for (let j = i - 1; j >= 0 && dayMs(runs[j].date) >= dayMs(r.date) - 30 * DAY; j--) ref = Math.max(ref, runs[j].km);
    r.ref = ref || null;
    r.limit = ref ? ref * 1.1 : null;
    r.ratio = ref ? r.km / ref : null;
    r.cat = catOf(r.ratio);
  });
  const now = dayMs(todayIso);
  const recent = runs.filter((r) => dayMs(r.date) > now - 30 * DAY && dayMs(r.date) <= now);
  const longest = recent.reduce((m, r) => (!m || r.km > m.km ? r : m), null);
  return {
    runs, longest, last: runs[runs.length - 1],
    cap: longest ? longest.km * 1.1 : null,
    spikes: runs.filter((r) => dayMs(r.date) > now - 365 * DAY && r.ratio > 1.1).length,
  };
}

export function longRunCard(chk) {
  if (!chk?.longest) {
    return card({ title: t("Check 2 · single run"), body: empty(t("No run in the last 30 days"), t("Start short: your first runs set the reference.")) });
  }
  const { last, longest } = chk;
  const [lvl, word] = longState(last.cat);
  const pct = f.isNum(last.ratio) ? (last.ratio - 1) * 100 : null;
  const spike = ["small", "moderate", "large"].includes(last.cat);
  const text = spike
    ? t("Your last run was {pct} % longer than your longest of the 30 days before it: a spike. Let your body absorb it before the next long run.", { pct: f.num(pct, pct < 20 ? 1 : 0) })
    : t("Your longest run of the last 30 days is {km} km. Going more than 10 % beyond it counts as a spike, even in a calm week.", { km: f.num(longest.km, 1) });
  return card({
    cls: `glow pl-risk pl-long pl-${lvl === "neutral" ? "good" : lvl}`,
    body: `
      <div class="eyebrow">${t("Check 2 · single run")}</div>
      <div class="pl-long-lbl">${t("Your next run: up to")}</div>
      <div class="hero-row"><div class="hero-num">${f.num(chk.cap, 1)}<span class="hero-unit">km</span></div></div>
      <p class="pt-text">${text}</p>
      <dl class="kv">
        <dt>${t("Longest run, last 30 days")}</dt><dd><b>${f.num(longest.km, 1)} km</b> · ${f.dateShort(longest.date)}</dd>
        <dt>${t("Last run")}</dt><dd><b>${f.num(last.km, 1)} km</b>${pct == null ? "" : ` · ${pctOver(last.ratio)}`} ${status(lvl, word)}</dd>
        <dt>${t("Spike runs in the last 12 months")}</dt><dd><b>${f.num(chk.spikes)}</b></dd>
      </dl>
      <p class="pf-note">${t("Your week can look calm while one run jumps. Among 5,205 runners followed for 18 months, a run more than 10 % longer than their longest of the previous 30 days came with 1.5 to 2.3 times the injury rate (Frandsen et al., BJSM 2025).")}</p>`,
  });
}

export function drawLongRuns(chk, node = "#pl-long", weeks = 16) {
  if (!chk || !document.querySelector(node)) return;
  const from = f.isoDate(f.addDays(f.today(), -weeks * 7));
  const rs = chk.runs.filter((r) => r.date >= from);
  const color = { ok: T.text2, small: T.serious, moderate: T.serious, large: T.critical, none: T.text3 };
  const c = chart(node, {
    animation: false,
    grid: { left: 40, right: 16, top: 16, bottom: 28 },
    tooltip: {
      trigger: "item",
      formatter: (p) => {
        const r = rs[p.dataIndex];
        if (!r) return "";
        const pct = f.isNum(r.ratio) ? ` · ${pctOver(r.ratio)}` : "";
        return ttTitle(f.dateDay(r.date)) + ttRow(color[r.cat], `${f.num(r.km, 1)} km${pct}`, longState(r.cat)[1])
          + (r.limit ? ttRow(T.text1, t("limit {km} km", { km: f.num(r.limit, 1) }), "") : "");
      },
    },
    xAxis: { type: "time", axisLabel: { formatter: (v) => f.dateShort(f.isoDate(new Date(v))), hideOverlap: true } },
    yAxis: { type: "value", name: "km", nameTextStyle: { color: T.text3 }, splitNumber: 4 },
    series: [
      { type: "bar", barMaxWidth: 9, data: rs.map((r) => ({
        value: [r.at, +r.km.toFixed(2)], itemStyle: { color: color[r.cat], borderRadius: [2, 2, 0, 0] },
        // spikes are labelled: on a phone 16 weeks of bars are thin
        label: r.ratio > 1.1 ? { show: true, position: "top", formatter: pctOver(r.ratio), color: color[r.cat], fontSize: 11, fontWeight: 600 } : undefined,
      })) },
      { type: "line", step: "end", showSymbol: false, silent: true, color: T.text1, lineStyle: { width: 1.4, type: "dashed" },
        data: rs.filter((r) => r.limit).map((r) => [r.at, +r.limit.toFixed(2)]), tooltip: { show: false } },
    ],
  });
  c?.on("click", (p) => { const r = p.seriesIndex === 0 ? rs[p.dataIndex] : null; if (r?.id) location.hash = `#/activity/${r.id}`; });
}

// ---------------------------------------------------------------- aerobic efficiency
function efficiencyCard(en) {
  const s = (en?.series || []).filter((r) => f.isNum(r.v150));
  if (s.length < 2) return card({ title: t("Your pace at a given heart rate"), body: empty(t("Not enough steady runs yet")) });
  const last = s[s.length - 1];
  const ref = s.filter((r) => r.date <= f.isoDate(f.addDays(f.parseDate(last.date), -182))).pop();
  const pct = ref ? (last.v150 / ref.v150 - 1) * 100 : null;
  const head = pct == null ? ""
    : `<div class="pl-eff ${pct >= 0.5 ? "up" : pct <= -0.5 ? "down" : ""}">
        <div class="hero-num">${f.signed(pct, 1)}<span class="hero-unit">%</span></div>
        <p>${Math.abs(pct) < 0.5
          ? t("Your aerobic efficiency is <b>stable</b> over 6 months: same heart rate, same pace.")
          : pct > 0
            ? t("At the same heart rate, you run <b>{pct} % faster</b> than 6 months ago: your heart pushes you further on every beat.", { pct: f.num(pct, 1) })
            : t("At the same heart rate, you run <b>{pct} % slower</b> than 6 months ago (less volume, heat, fatigue?).", { pct: f.num(-pct, 1) })}</p>
        <p class="muted small">${t("Measured on the steady parts of your runs (intervals excluded), corrected for hills. {from} → {to} at 150 bpm.", { from: `${f.paceSec(paceOf(ref.v150))}/km`, to: `${f.paceSec(paceOf(last.v150))}/km` })}</p>
      </div>`;
  return card({
    title: t("Your pace at a given heart rate"),
    sub: t("Fitted each week on your last 6 weeks of runs"),
    body: `<div class="pl-effgrid">
      <div>${head}<div class="pf-tiles" id="pf-eng-tiles"></div></div>
      <div><div class="legend"><span><i class="line" style="background:${T.seq[8]}"></i>${t("at {hr} bpm", { hr: 150 })}</span><span><i class="line" style="background:${T.seq[4]}"></i>${t("at {hr} bpm", { hr: 165 })}</span></div>
      <div id="pf-engser" class="chart" style="height:260px"></div></div>
    </div>`,
  });
}

