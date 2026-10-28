// Activity page add-ons: interval-session analysis, engine/race helpers.
import { api } from "../api.js";
import { T, ttRow, ttTitle } from "../theme.js";
import { card, chart, stat, status, seg, onSeg } from "../ui.js";
import * as f from "../fmt.js";
import { t } from "../i18n.js";

// ---------------------------------------------------------------- race flag control
export const ENGINE_TIP = t("Gap between your HR on this run and the HR your “engine” (pace ↔ HR relationship over the previous 42 days) predicts at the same pace. Positive = costlier than usual (fatigue, heat, illness…).");

export function raceControl(a) {
  // race_user: explicit override (1/0); absent/null = automatic detection
  const state = a.race_user === 1 ? "1" : a.race_user === 0 ? "0" : "auto";
  const auto = state !== "auto" ? t("Auto") : a.is_race ? t("Auto (yes)") : t("Auto (no)");
  return `<div class="act-racectl"><span class="muted">${t("Race")}</span>${seg("race", [["auto", auto], ["1", t("Yes")], ["0", t("No")]], state)}</div>`;
}

export function bindRaceControl(root, id) {
  onSeg(root, "race", async (v) => {
    try {
      await api.put(`/api/activities/${id}/race`, { value: v === "auto" ? null : v === "1" });
    } catch (e) { console.error(e); }
    window.dispatchEvent(new HashChangeEvent("hashchange"));  // re-render with the new flag
  });
}

// ---------------------------------------------------------------- interval analysis
const VERDICT = {
  progressive: ["good", t("Progressive")], steady: ["good", t("Steady")], fair: ["neutral", t("Fair")],
  uneven: ["warning", t("Uneven")], fading: ["serious", t("Fading")],
};
const repDist = (m) => (m >= 950 ? `${f.num(Math.round(m / 100) / 10, 1)} km` : `${f.num(Math.round(m / 10) * 10)} m`);

export function intervalsCard(iv) {
  const sm = iv.summary;
  const [lvl, lbl] = VERDICT[sm.verdict] || ["neutral", sm.verdict];
  const cvTxt = sm.cv <= 2.5 ? t("very even") : sm.cv <= 4.5 ? t("some variation") : t("variable");
  const kpis = [
    stat(t("Rep pace"), f.pace(sm.speed), "/km", t("best {pace}", { pace: f.pace(sm.best) })),
    stat(t("Consistency"), f.num(sm.cv, 1), t("% spread"), cvTxt),
    stat(t("Last vs first"), f.signed(sm.last_vs_first, 1), "%", t("+ = faster at the end")),
    sm.fade != null ? stat(t("Change within reps"), f.signed(sm.fade, 1), "%", t("2nd half vs 1st")) : "",
    sm.hrr60 != null ? stat(t("HR recovery in 60 s"), f.num(sm.hrr60), "bpm", t("drop after each rep")) : "",
    stat(t("Average rep HR"), f.num(sm.avg_hr), "bpm", sm.cost_trend != null ? t("cardiac cost {v} %/rep", { v: f.signed(sm.cost_trend, 1) }) : ""),
    sm.rest_ratio != null ? stat(t("Recovery / work"), f.num(sm.rest_ratio * 100), "%", t("recovery vs rep time")) : "",
  ].join("");
  const rows = iv.reps.map((r) => `<tr style="cursor:default">
      <td>${r.index}</td><td class="r">${repDist(r.distance)}</td><td class="r">${f.duration(r.duration)}</td>
      <td class="r"><b>${f.pace(r.speed)}</b></td><td class="r">${f.num(r.avg_hr)}</td><td class="r">${f.num(r.max_hr)}</td>
      <td class="r">${r.fade == null ? "–" : `${f.signed(r.fade, 1)} %`}</td><td class="r">${r.hrr60 == null ? "–" : f.num(r.hrr60)}</td>
      <td class="r">${f.num(r.cadence)}</td><td class="r">${f.num(r.gct)}</td></tr>`).join("");
  return card({
    id: "act-iv",
    title: t("Interval analysis"),
    sub: iv.source === "laps"
      ? t("{n} × {dist} · reps from your structured workout (watch laps)", { n: sm.n, dist: repDist(sm.rep_distance) })
      : t("{n} × {dist} · reps detected from speed", { n: sm.n, dist: repDist(sm.rep_distance) }),
    actions: status(lvl, lbl),
    body: `
      <p class="iv-why">${f.esc(t(sm.why))}</p>
      <div class="stat-grid iv-kpis">${kpis}</div>
      <div class="iv-grid">
        <div>
          <div id="iv-chart" class="chart" style="height:290px"></div>
          <div class="legend iv-legend">
            <span><i class="line" style="background:${T.pos}"></i>${t("Average pace of each rep")}</span>
            <span><i class="line" style="background:${T.text3}"></i>${t("Change 1st → 2nd half")}</span>
            <span><i class="line" style="background:${T.fatigue}"></i>${t("Average HR")}</span>
            <span><i class="iv-ring"></i>${t("Max HR")}</span>
          </div>
        </div>
        <div class="table-wrap iv-table"><table class="data"><thead><tr><th>#</th><th class="r">${t("Dist.")}</th><th class="r">${t("Duration")}</th><th class="r">${t("Pace")}</th>
          <th class="r">${t("Avg HR")}</th><th class="r">${t("Max HR")}</th><th class="r">${t("Trend")}</th><th class="r">${t("Rec. 60 s")}</th><th class="r">${t("Cad.")}</th><th class="r">${t("GCT (ms)")}</th></tr></thead>
          <tbody>${rows}</tbody></table></div>
      </div>
      <div class="iv-sim">
        <div class="iv-sim-head"><h3>${t("Progress across your similar sessions")}</h3><span class="muted">${t("same number of reps (±1) · same distance (±15%)")}</span></div>
        <div id="iv-sim" class="chart" style="height:290px"></div>
        <div id="iv-sim-foot" class="legend"></div>
      </div>`,
  });
}

function niceRange(lo, hi, steps, n = 4) {
  const span = Math.max(hi - lo, 1e-6);
  const step = steps.find((st) => span / st <= n) || steps[steps.length - 1];
  return { min: Math.floor((lo - span * 0.08) / step) * step, max: Math.ceil((hi + span * 0.08) / step) * step, interval: step };
}

export function drawIntervals(view, iv) {
  const reps = iv.reps;
  const cats = reps.map((r) => `R${r.index}`);
  // first/second-half paces reconstructed from the mean speed and the within-rep change
  const halves = reps.map((r) => {
    if (r.fade == null) return null;
    const v1 = (2 * r.speed) / (2 + r.fade / 100);
    return [1000 / v1, 1000 / (v1 * (1 + r.fade / 100))];
  });
  const paces = reps.map((r) => 1000 / r.speed);
  const allP = paces.concat(halves.flat().filter((x) => x != null));
  const yr = niceRange(Math.min(...allP), Math.max(...allP), [2, 5, 10, 15, 30, 60]);
  const hrs = reps.flatMap((r) => [r.avg_hr, r.max_hr]).filter((x) => x != null);
  const hr = hrs.length ? niceRange(Math.min(...hrs), Math.max(...hrs), [5, 10, 20, 40], 1.2) : { min: 100, max: 200, interval: 50 };
  chart(view.querySelector("#iv-chart"), {
    animation: false,
    grid: [{ left: 52, right: 24, top: 22, height: "50%" }, { left: 52, right: 24, top: "72%", bottom: 26 }],
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    xAxis: [
      { type: "category", data: cats, gridIndex: 0, axisLabel: { show: false }, axisLine: { show: false } },
      { type: "category", data: cats, gridIndex: 1 },
    ],
    yAxis: [
      { type: "value", gridIndex: 0, inverse: true, ...yr, axisLabel: { formatter: (y) => f.paceSec(y) } },
      { type: "value", gridIndex: 1, ...hr },
    ],
    tooltip: {
      trigger: "axis",
      formatter: (ps) => {
        const r = reps[ps[0].dataIndex];
        const h = halves[ps[0].dataIndex];
        return ttTitle(t("Rep {i} · {dist} in {time}", { i: r.index, dist: repDist(r.distance), time: f.duration(r.duration) }))
          + ttRow(T.pos, `${f.pace(r.speed)} /km`, t("average pace"))
          + (h ? ttRow(T.text3, `${f.paceSec(h[0])} → ${f.paceSec(h[1])}`, t("1st → 2nd half")) : "")
          + (r.avg_hr ? ttRow(T.fatigue, `${f.num(r.avg_hr)} bpm`, t("avg HR (max {max})", { max: f.num(r.max_hr) })) : "")
          + (r.hrr60 != null ? ttRow(T.text3, `−${f.num(r.hrr60)} bpm`, t("HR recovered in 60 s")) : "")
          + (r.t90 != null ? ttRow(T.text3, `${f.num(r.t90)} s`, t("to reach 90% of the rep's max HR")) : "");
      },
    },
    series: [
      { name: t("Change 1st → 2nd half"), type: "custom", xAxisIndex: 0, yAxisIndex: 0, z: 1, silent: true,
        data: halves.map((h, i) => (h ? [i, h[0], h[1]] : [i, NaN, NaN])),
        renderItem: (params, apiR) => {
          if (Number.isNaN(apiR.value(1))) return null;
          const p0 = apiR.coord([apiR.value(0), apiR.value(1)]);
          const p1 = apiR.coord([apiR.value(0), apiR.value(2)]);
          const x = p0[0] + 16;  // beside the mean dot
          return { type: "group", children: [
            { type: "line", shape: { x1: x, y1: p0[1], x2: x, y2: p1[1] }, style: { stroke: T.text3, lineWidth: 2, lineCap: "round" } },
            { type: "circle", shape: { cx: x, cy: p1[1], r: 3.5 }, style: { fill: T.text3 } },
          ] };
        } },
      { name: t("Pace"), type: "line", xAxisIndex: 0, yAxisIndex: 0, data: paces, color: T.pos, symbol: "circle", symbolSize: 11,
        showSymbol: true, lineStyle: { width: 1.5, opacity: 0.6 }, itemStyle: { borderColor: T.surface, borderWidth: 2 },
        label: { show: reps.length <= 12, position: "left", distance: 8, formatter: (p) => f.paceSec(p.value), color: T.text2, fontSize: 11 } },
      { name: t("Average HR"), type: "line", xAxisIndex: 1, yAxisIndex: 1, data: reps.map((r) => r.avg_hr), color: T.fatigue,
        symbol: "circle", symbolSize: 9, showSymbol: true, itemStyle: { borderColor: T.surface, borderWidth: 2 } },
      { name: t("Max HR"), type: "scatter", xAxisIndex: 1, yAxisIndex: 1, data: reps.map((r) => r.max_hr), symbolSize: 9,
        itemStyle: { color: "transparent", borderColor: T.fatigue, borderWidth: 2 } },
    ],
  });
}

export function drawIvSimilar(view, iv, a) {
  const foot = view.querySelector("#iv-sim-foot");
  const node = view.querySelector("#iv-sim");
  const sims = (iv.similar || []).filter((x) => x.speed);
  if (!sims.length) {
    node.style.height = "auto";
    node.innerHTML = `<p class="muted iv-empty">${t("No comparable session in your history yet: this one will be the reference for the next ones.")}</p>`;
    return;
  }
  const sm = iv.summary;
  const cur = { id: a.id, date: a.date, name: a.strava?.name || a.name, speed: sm.speed, avg_hr: sm.avg_hr, verdict: sm.verdict, n: sm.n, rep_distance: sm.rep_distance };
  const all = [...sims, cur].sort((p, q) => (p.date < q.date ? -1 : 1));
  const ts = (x) => f.parseDate(x.date).getTime();
  const paces = all.map((x) => 1000 / x.speed);
  const yr = niceRange(Math.min(...paces), Math.max(...paces), [2, 5, 10, 15, 30, 60]);
  const hrs = all.map((x) => x.avg_hr).filter((x) => x != null);
  const hr = hrs.length ? niceRange(Math.min(...hrs), Math.max(...hrs), [5, 10, 20, 40], 1.2) : { min: 140, max: 190, interval: 25 };
  const ptsOf = (fn) => all.map((x) => ({
    value: [ts(x), fn(x)],
    itemStyle: x.id === a.id ? { color: T.accent, borderColor: T.surface, borderWidth: 3 } : undefined,
    symbolSize: x.id === a.id ? 15 : 10,
  }));
  const c = chart(node, {
    animation: false,
    grid: [{ left: 52, right: 24, top: 18, height: "44%" }, { left: 52, right: 24, top: "64%", bottom: 26 }],
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    xAxis: [
      { type: "time", gridIndex: 0, axisLabel: { show: false }, axisLine: { show: false }, splitLine: { show: false } },
      { type: "time", gridIndex: 1, axisLabel: { formatter: (v) => f.dateShort(f.isoDate(new Date(v))), hideOverlap: true }, splitLine: { show: false } },
    ],
    yAxis: [
      { type: "value", gridIndex: 0, inverse: true, ...yr, axisLabel: { formatter: (y) => f.paceSec(y) } },
      { type: "value", gridIndex: 1, ...hr },
    ],
    tooltip: {
      trigger: "item",
      formatter: (p) => {
        const x = all[p.dataIndex];
        const lbl = (VERDICT[x.verdict] || [null, x.verdict || ""])[1];
        return ttTitle(x.id === a.id ? t("{date} · this session", { date: f.dateDay(x.date) }) : f.dateDay(x.date)) + `<b>${f.esc(x.name || "")}</b>`
          + ttRow(T.pos, `${f.pace(x.speed)} /km`, t("average rep pace ({n} × {dist})", { n: x.n, dist: repDist(x.rep_distance) }))
          + (x.avg_hr ? ttRow(T.fatigue, `${f.num(x.avg_hr)} bpm`, t("Average rep HR")) : "")
          + (lbl ? `<div class="tt-row"><span class="tt-key" style="background:transparent"></span><span>${f.esc(lbl)}</span></div>` : "");
      },
    },
    series: [
      { type: "line", xAxisIndex: 0, yAxisIndex: 0, data: ptsOf((x) => 1000 / x.speed), color: T.pos, symbol: "circle", showSymbol: true,
        lineStyle: { width: 1.5, opacity: 0.5 }, itemStyle: { borderColor: T.surface, borderWidth: 2 } },
      { type: "line", xAxisIndex: 1, yAxisIndex: 1, data: ptsOf((x) => x.avg_hr), color: T.fatigue, symbol: "circle", showSymbol: true,
        lineStyle: { width: 1.5, opacity: 0.5 }, itemStyle: { borderColor: T.surface, borderWidth: 2 } },
    ],
  });
  c.on("click", (p) => { const x = all[p.dataIndex]; if (x && x.id !== a.id) location.hash = `#/activity/${x.id}`; });
  const prev = sims.filter((x) => x.date < a.date).sort((p, q) => (p.date < q.date ? 1 : -1))[0];
  let note = "";
  if (prev) {
    const dp = 1000 / sm.speed - 1000 / prev.speed;
    const dh = sm.avg_hr != null && prev.avg_hr != null ? sm.avg_hr - prev.avg_hr : null;
    const vals = { date: f.dateShort(prev.date), v: f.num(Math.abs(dp)), hr: f.signed(dh) };
    const txt = dh == null
      ? (dp <= 0 ? t("Vs the previous session ({date}): <b>{v} s/km faster</b>", vals) : t("Vs the previous session ({date}): <b>{v} s/km slower</b>", vals))
      : (dp <= 0 ? t("Vs the previous session ({date}): <b>{v} s/km faster</b> at <b>{hr} bpm</b>", vals)
        : t("Vs the previous session ({date}): <b>{v} s/km slower</b> at <b>{hr} bpm</b>", vals));
    note = `<span class="iv-note">${txt}</span>`;
  }
  foot.innerHTML = `<span><i class="line" style="background:${T.pos}"></i>${t("Average rep pace")}</span><span><i class="line" style="background:${T.fatigue}"></i>${t("Average rep HR")}</span><span><i class="act-dot" style="background:${T.accent}"></i>${t("this session")}</span>${note}`;
}
