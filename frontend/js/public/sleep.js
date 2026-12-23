// Public edition — Sleep & recovery: last night, sleep windows, stages, HRV and what a
// training day does to the following night (in plain words first, charts second).
import { api } from "../api.js";
import { t, tn } from "../i18n.js";
import { T, ttRow, ttTitle } from "../theme.js";
import { card, chart, stat, status, empty, seg, onSeg, disposeCharts } from "../ui.js";
import { stageBar, drawWindow, drawStages, drawHrv, clockH, fmtClock } from "../pages/sleep.js";
import * as f from "../fmt.js";

const RANGES = [["30", t("{n} d", { n: 30 })], ["90", t("{n} d", { n: 90 })], ["182", t("6 months")], ["365", t("1 year")]];
const STORE = "pub.sleep.range";
const mean = (a) => { const s = a.filter(f.isNum); return s.length ? s.reduce((x, y) => x + y, 0) / s.length : null; };
const sd = (a) => {
  const s = a.filter(f.isNum); if (s.length < 2) return null;
  const m = mean(s); return Math.sqrt(s.reduce((x, y) => x + (y - m) ** 2, 0) / (s.length - 1));
};

export async function render(view) {
  const start = f.isoDate(f.addDays(f.today(), -400));
  const [well, load] = await Promise.all([api.get(`/api/wellness?start=${start}`), api.get(`/api/load?start=${start}`)]);
  const nights = well.filter((r) => r.sleep_seconds);
  if (!nights.length) {
    view.innerHTML = card({ body: empty(t("No nights yet"), t("Sleep and heart-rate variability come with a watch that tracks your nights.")) });
    return;
  }
  // a phone shows a month by default: 90 bars per chart don't fit on a narrow screen
  let range = innerWidth < 860 ? "30" : "90";
  try { range = localStorage.getItem(STORE) || range; } catch { /* storage blocked */ }

  view.innerHTML = `
    <div class="filters">${seg("range", RANGES, range)}<span class="muted sl-note">${t("A night is dated by the morning it ends.")}</span></div>
    <div class="grid">
      <div class="span-6" id="ps-last"></div>
      <div class="span-6" id="ps-avg"></div>
      <div class="span-12" id="ps-impact"></div>
      <div class="span-12">${card({ title: t("Sleep windows"), sub: t("From bedtime to wake-up, one bar per night · the lighter, the better the sleep score"), body: `<div class="chart tall" id="sl-window"></div>` })}</div>
      <div class="span-7">${card({ title: t("Sleep stages"), sub: t("Hours of deep, light and REM sleep, night by night"), body: `<div class="legend" id="sl-stage-leg"></div><div class="chart" id="sl-stages"></div>` })}</div>
      <div class="span-5">${card({ title: t("Heart rate variability"), sub: t("Measured overnight · inside the grey band = your normal"), body: `<div class="legend" id="sl-hrv-leg"></div><div class="chart" id="sl-hrv"></div>` })}</div>
    </div>`;

  const draw = () => {
    disposeCharts();
    const days = Number(range);
    const from = f.isoDate(f.addDays(f.today(), -days + 1));
    const rows = well.filter((r) => r.date >= from);
    const nr = rows.filter((r) => r.sleep_seconds);
    document.getElementById("ps-last").innerHTML = lastNight(nights);
    document.getElementById("ps-avg").innerHTML = averages(nr, days);
    impact(well, load, from);
    drawWindow(nr);
    drawStages(nr);
    drawHrv(rows);
  };
  onSeg(view, "range", (v) => { range = v; try { localStorage.setItem(STORE, v); } catch { /* ignore */ } draw(); });
  draw();
}

// ---------------------------------------------------------------- cards
function lastNight(nights) {
  const n = nights[nights.length - 1];
  const prev = nights.slice(-29, -1);
  const scoreLvl = n.sleep_score >= 80 ? "good" : n.sleep_score >= 60 ? "warning" : "serious";
  const args = { n: f.num(n.sleep_score) };
  const chip = n.sleep_score >= 80 ? t("score {n} · good", args) : n.sleep_score >= 60 ? t("score {n} · fair", args) : t("score {n} · poor", args);
  const vs = (v, ref, unit, digits = 0) => (f.isNum(v) && f.isNum(ref) ? `<span class="muted">${t("{d} vs usual", { d: `${f.signed(v - ref, digits)}${unit}` })}</span>` : "");
  const pct = (v) => (n.sleep_seconds && v ? f.num((v / n.sleep_seconds) * 100) : "–");
  return card({
    cls: "glow",
    title: t("Last night"),
    sub: `${f.dateLong(n.date)} · ${fmtClock(clockH(n.sleep_start))} → ${fmtClock(clockH(n.sleep_end))}`,
    body: `
      <div class="hero-row"><div class="hero-num">${f.hm(n.sleep_seconds)}</div>${n.sleep_score ? status(scoreLvl, chip) : ""}</div>
      ${stageBar(n)}
      <div class="legend sl-legend">
        <span><i style="background:${T.deep}"></i>${t("Deep")} <b>${f.hm(n.deep_seconds)}</b> <span class="muted">${t("{n}%", { n: pct(n.deep_seconds) })}</span></span>
        <span><i style="background:${T.light}"></i>${t("Light")} <b>${f.hm(n.light_seconds)}</b></span>
        <span><i style="background:${T.rem}"></i>${t("REM")} <b>${f.hm(n.rem_seconds)}</b> <span class="muted">${t("{n}%", { n: pct(n.rem_seconds) })}</span></span>
        <span><i style="background:${T.awake}"></i>${t("Awake")} <b>${f.hm(n.awake_seconds)}</b></span>
      </div>
      <dl class="kv" style="margin-top:14px">
        <dt>${t("Duration")}</dt><dd>${f.hm(n.sleep_seconds)} ${vs(n.sleep_seconds / 60, mean(prev.map((x) => x.sleep_seconds / 60)), " min")}</dd>
        <dt>${t("Heart rate variability")}</dt><dd>${f.num(n.hrv_overnight)} ms ${vs(n.hrv_overnight, mean(prev.map((x) => x.hrv_overnight)), " ms")}</dd>
        <dt>${t("Resting heart rate")}</dt><dd>${f.num(n.resting_hr)} bpm ${vs(n.resting_hr, mean(prev.map((x) => x.resting_hr)), " bpm", 1)}</dd>
      </dl>`,
  });
}

function averages(nr, days) {
  const label = RANGES.find(([v]) => Number(v) === days)?.[1] || "";
  if (!nr.length) return card({ title: t("Your sleep"), body: empty(t("No nights in this period")) });
  const hrs = nr.map((r) => r.sleep_seconds / 3600);
  const beds = nr.map((r) => clockH(r.sleep_start)).filter(f.isNum);
  const wakes = nr.map((r) => clockH(r.sleep_end)).filter(f.isNum);
  const over7 = (hrs.filter((h) => h >= 7).length / hrs.length) * 100;
  const spread = (sd(beds) || 0) * 60;
  const [rLvl, rWord] = spread <= 30 ? ["good", t("very regular")] : spread <= 60 ? ["neutral", t("fairly regular")] : ["warning", t("irregular")];
  return card({
    title: t("Your sleep"),
    sub: tn(nr.length, "{n} night · {range}", "{n} nights · {range}", { range: label }),
    body: `<div class="stat-grid two">
      ${stat(t("Average night"), f.hm(mean(hrs) * 3600))}
      ${stat(t("Nights of 7 h or more"), f.num(over7), "%")}
      ${stat(t("Average bedtime"), fmtClock(mean(beds)), "", status(rLvl, t("{word} · ± {n} min", { word: rWord, n: f.num(spread) })))}
      ${stat(t("Average wake-up"), fmtClock(mean(wakes)))}
    </div>
    <p class="pf-note">${t("Adults need 7 to 9 hours; athletes often benefit from the upper end. A regular bedtime matters almost as much as duration.")}</p>`,
  });
}

// ---------------------------------------------------------------- training -> next night
function impact(well, load, from) {
  const host = document.getElementById("ps-impact");
  const byDate = new Map(well.map((r) => [r.date, r]));
  const idx = new Map(well.map((r, i) => [r.date, i]));
  const rows = [];
  for (const l of load) {
    if (l.date < from) continue;
    const w = byDate.get(f.isoDate(f.addDays(f.parseDate(l.date), 1)));
    const i = idx.get(l.date);
    if (!w || i == null) continue;
    // personal reference: the 7 nights up to the night before the training day
    const win = well.slice(Math.max(0, i - 6), i + 1);
    const ref = (k) => mean(win.map((r) => r[k]));
    const hrvRef = ref("hrv_overnight"), rhrRef = ref("resting_hr"), sleepRef = ref("sleep_seconds"), scoreRef = ref("sleep_score");
    rows.push({
      load: l.load || 0,
      hrv: f.isNum(w.hrv_overnight) && hrvRef ? (w.hrv_overnight / hrvRef - 1) * 100 : null,
      rhr: f.isNum(w.resting_hr) && rhrRef ? w.resting_hr - rhrRef : null,
      sleep: w.sleep_seconds && sleepRef ? (w.sleep_seconds - sleepRef) / 60 : null,
      score: f.isNum(w.sleep_score) && scoreRef ? w.sleep_score - scoreRef : null,
    });
  }
  const pos = rows.filter((r) => r.load > 0).map((r) => r.load).sort((a, b) => a - b);
  if (rows.length < 20 || pos.length < 9) {
    host.innerHTML = card({ title: t("What training does to your next night"), body: empty(t("Not enough days in this period"), t("Pick a longer period to compare nights after easy and hard days.")) });
    return;
  }
  const q1 = pos[Math.floor(pos.length / 3)], q2 = pos[Math.floor((2 * pos.length) / 3)];
  const groups = [
    { name: t("Rest day"), short: t("Rest"), test: (r) => r.load === 0, color: T.text3 },
    { name: t("Easy day"), short: t("Easy"), test: (r) => r.load > 0 && r.load < q1, color: T.seq[2] },
    { name: t("Medium day"), short: t("Medium"), test: (r) => r.load >= q1 && r.load < q2, color: T.seq[5] },
    { name: t("Hard day"), short: t("Hard"), test: (r) => r.load >= q2, color: T.seq[8] },
  ];
  // [field, title, unit, digits, sentence for "hard day vs rest day"]; gaps vs the previous 7 nights
  const metrics = [
    ["hrv", t("Heart rate variability"), "%", 1, (d) => (d < 0 ? t("<b>{v} % lower</b> heart rate variability", { v: f.num(-d) }) : t("<b>{v} % higher</b> heart rate variability", { v: f.num(d) }))],
    ["rhr", t("Resting heart rate"), "bpm", 1, (d) => (d > 0 ? t("<b>{v} bpm higher</b> resting heart rate", { v: f.num(d, 1) }) : t("<b>{v} bpm lower</b> resting heart rate", { v: f.num(-d, 1) }))],
    ["sleep", t("Sleep duration"), "min", 0, (d) => (d < 0 ? t("<b>{v} min less</b> sleep", { v: f.num(-d) }) : t("<b>{v} min more</b> sleep", { v: f.num(d) }))],
    ["score", t("Sleep score"), "", 0, (d) => (d < 0 ? t("a sleep score <b>{v} points lower</b>", { v: f.num(-d) }) : t("a sleep score <b>{v} points higher</b>", { v: f.num(d) }))],
  ];
  const stats = Object.fromEntries(metrics.map(([k]) => [k, groups.map((g) => {
    const v = rows.filter(g.test).map((r) => r[k]).filter(f.isNum);
    const s = sd(v);
    return { m: mean(v), ci: s && v.length > 1 ? (1.96 * s) / Math.sqrt(v.length) : 0, n: v.length };
  })]));
  // plain-language summary: hard day vs rest day, only where the gap is clear of the noise
  const facts = metrics.map(([k, , , , say]) => {
    const [rest, , , hard] = stats[k];
    if (!f.isNum(rest.m) || !f.isNum(hard.m)) return null;
    const d = hard.m - rest.m;
    const clear = Math.abs(d) > Math.hypot(rest.ci, hard.ci);
    return clear ? `<li>${say(d)}</li>` : null;
  }).filter(Boolean);
  const nHard = rows.filter(groups[3].test).length, nRest = rows.filter(groups[0].test).length;
  host.innerHTML = card({
    cls: "glow",
    title: t("What training does to your next night"),
    sub: t("Your nights after rest days, compared with your nights after your hardest days ({hard} hard days, {rest} rest days in this period)", { hard: nHard, rest: nRest }),
    body: `<div class="ps-impact">
      <div class="ps-facts">
        <div class="eyebrow">${t("After a hard day rather than a rest day, your next night has")}</div>
        ${facts.length ? `<ul>${facts.join("")}</ul>` : `<p>${t("No clear difference with your rest days: your recovery absorbs your hard days well.")}</p>`}
        <p class="pf-note">${t("Hard day = your hardest third of training days. Each night is compared with your 7 nights before, so a busy period doesn't skew it. Bars: average gap · thin line: its 95 % range. A pattern in your data, not proof of cause.")}</p>
      </div>
      <div class="ps-multiples">${metrics.map(([k, title]) => `<div><div class="sl-mtitle">${title}</div><div class="chart short" id="ps-m-${k}"></div></div>`).join("")}</div>
    </div>`,
  });
  for (const [k, , unit, digits] of metrics) drawGroups(`#ps-m-${k}`, groups, stats[k], unit, digits);
}

// every metric is a gap vs the 7 nights before the training day: bars start at zero
function drawGroups(sel, groups, stats, unit, digits) {
  const fmt = (v) => `${f.signed(Number(v.toFixed(digits)) || 0, digits)}${unit === "%" ? " %" : unit ? ` ${unit}` : ""}`;
  const vals = stats.flatMap((s) => [s.m - s.ci, s.m + s.ci]).filter(f.isNum);
  const lo = Math.min(...vals), hi = Math.max(...vals), padv = (hi - lo) * 0.25 || 1;
  chart(sel, {
    animation: false,
    grid: { left: 8, right: 8, top: 22, bottom: 24 },
    tooltip: {
      formatter: (p) => {
        const s = stats[p.dataIndex];
        return ttTitle(groups[p.dataIndex].name) + ttRow(groups[p.dataIndex].color, fmt(s.m), t("on average"), true)
          + `<div class="tt-row"><span>${tn(s.n, "{n} night", "{n} nights")} · ${t("± {ci} (95 % range)", { ci: f.num(s.ci, digits) })}</span></div>`;
      },
    },
    xAxis: { type: "category", data: groups.map((g) => g.short), axisLabel: { fontSize: 10, interval: 0 }, axisLine: { show: false } },
    yAxis: { type: "value", show: false, min: Math.min(0, lo - padv), max: Math.max(0, hi + padv) },
    series: [
      {
        type: "bar", barWidth: "52%",
        data: stats.map((s, i) => ({ value: s.m, itemStyle: { color: groups[i].color, borderRadius: s.m >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4] },
          label: { position: s.m >= 0 ? "top" : "bottom" } })),
        label: { show: true, color: T.text2, fontSize: 10, formatter: (p) => fmt(p.value) },
        markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: T.axis, type: "solid", width: 1 }, data: [{ yAxis: 0 }] },
      },
      {
        type: "custom", silent: true, z: 5,
        data: stats.map((s, i) => [i, s.m - s.ci, s.m + s.ci]),
        renderItem: (p, a) => {
          const l = a.coord([a.value(0), a.value(1)]), h = a.coord([a.value(0), a.value(2)]);
          return { type: "line", shape: { x1: l[0], y1: l[1], x2: h[0], y2: h[1] }, style: { stroke: "rgba(238,240,244,0.45)", lineWidth: 1.2 } };
        },
      },
    ],
  });
}
