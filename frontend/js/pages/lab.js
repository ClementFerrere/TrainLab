// Lab — correlation explorer between training, performance, sleep and recovery.
import { api, qs } from "../api.js";
import { t, tn } from "../i18n.js";
import { T, SPORTS, ttRow, ttTitle } from "../theme.js";
import { card, chart, empty, seg, onSeg, disposeCharts } from "../ui.js";
import * as f from "../fmt.js";

const PERIODS = [["182", t("6 months")], ["365", t("1 year")], ["730", t("2 years")], ["all", t("All")]];
const LAGS = [-3, -2, -1, 0, 1, 2, 3];
const SMOOTH = [["1", t("Raw")], ["7", t("{n} d", { n: 7 })], ["28", t("{n} d", { n: 28 })]];
const C_X = SPORTS.run.color;   // categorical slot 1
const C_Y = SPORTS.bike.color;  // categorical slot 2
const C_POINT = SPORTS.run.color;

const MATRIX_KEYS = ["load", "atl", "tsb", "sleep_hours", "sleep_score", "deep_pct", "hrv", "resting_hr",
  "body_battery_high", "stress_avg", "run_ef", "run_hr", "run_rpe"];
const SHORT = {
  load: t("Load"), load_run: t("Run load"), run_km: t("Run km"), train_hours: t("Hours"), ctl: t("Fitness"), atl: t("Fatigue"),
  tsb: t("Form (TSB)"), acwr: t("ACWR"), monotony: t("Monotony"), run_ef: t("Run EF"), easy_ef: t("Easy-run EF"), run_speed: t("Speed"),
  run_hr: t("Run HR"), run_decoupling: t("Drift"), run_rpe: t("RPE"), run_feel: t("Feel"), run_cadence: t("Cadence"),
  run_gct: t("Ground contact"), run_vosc: t("Oscillation"), run_stride: t("Stride"), aerobic_te: t("Aerobic TE"), garmin_load: t("Garmin load"),
  vo2max: t("VO2max"), sleep_hours: t("Sleep"), sleep_score: t("Sleep score"), deep_pct: t("Deep %"), rem_pct: t("REM %"),
  awake_min: t("Time awake"), sleep_debt_3d: t("3-day debt"), bedtime_hour: t("Bedtime"), sleep_hr: t("Sleep HR"), sleep_stress: t("Night stress"),
  hrv: t("HRV"), hrv_dev: t("HRV vs 7 d"), resting_hr: t("Resting HR"), body_battery_high: t("Body Battery"), body_battery_charged: t("BB charged"),
  stress_avg: t("Stress"), respiration: t("Respiration"), steps: t("Steps"),
};
// Groups whose day-D value is the night before day D (backend group labels).
const NIGHT_GROUPS = ["Sleep", "Recovery"];
// Variables mechanically derived from one another: a correlation between them says little.
const FAMILIES = [
  ["load", "load_run", "run_km", "train_hours", "garmin_load"],
  ["ctl", "atl", "tsb", "acwr", "monotony"],
  ["hrv", "hrv_dev"],
  ["sleep_hours", "sleep_debt_3d", "deep_pct", "rem_pct"],
  ["run_speed", "run_ef", "easy_ef", "run_hr", "run_stride", "run_cadence"],
  ["body_battery_high", "body_battery_charged"],
];
const sameFamily = (a, b) => FAMILIES.some((fam) => fam.includes(a) && fam.includes(b));

// Weak / moderate / strong / very strong, by sign (whole phrases: word order and agreement differ in French).
const STRENGTH = {
  pos: [t("Weak positive correlation"), t("Moderate positive correlation"), t("Strong positive correlation"), t("Very strong positive correlation")],
  neg: [t("Weak negative correlation"), t("Moderate negative correlation"), t("Strong negative correlation"), t("Very strong negative correlation")],
};
function strength(r) {
  if (r == null) return "—";
  const a = Math.abs(r);
  if (a < 0.1) return t("Negligible correlation");
  return STRENGTH[r > 0 ? "pos" : "neg"][a < 0.3 ? 0 : a < 0.5 ? 1 : a < 0.7 ? 2 : 3];
}
function pfmt(p) {
  if (p == null) return "–";
  if (p < 0.001) return `< ${(0.001).toLocaleString(f.locale)}`;
  return p.toLocaleString(f.locale, { maximumSignificantDigits: 2 });
}
const lagLabel = (l) => (l === 0 ? t("D") : l > 0 ? t("D+{n}", { n: l }) : t("D−{n}", { n: -l }));

export async function render(view, { query }) {
  const vars = await api.get("/api/lab/variables", { ttl: 60000 });
  const meta = Object.fromEntries(vars.map((v) => [v.key, v]));
  const usable = vars.filter((v) => v.n >= 10);
  if (usable.length < 2) {
    view.innerHTML = `<div class="card">${empty(t("Not enough data yet"), t("The lab lights up as soon as Garmin has synced a few weeks of sessions and nights."), `<a class="btn primary" href="#/settings">${t("Connect Garmin")}</a>`)}</div>`;
    return;
  }
  const pick = (k, fallback) => (meta[k]?.n >= 10 ? k : fallback);
  const st = {
    x: pick(query.x, pick("load", usable[0].key)),
    y: pick(query.y, pick("hrv", usable[1].key)),
    lag: LAGS.includes(Number(query.lag)) ? Number(query.lag) : (query.lag === undefined ? 1 : 0),
    period: PERIODS.some(([v]) => v === query.p) ? query.p : "365",
    active: query.a === "1",
    smooth: "7",
    target: null,
    showDerived: false,
  };
  const label = (k) => t(meta[k]?.label) || k;
  const unitText = (k) => t(meta[k]?.unit);
  const unit = (k) => (unitText(k) ? ` (${unitText(k)})` : "");
  const short = (k) => SHORT[k] || label(k);

  const groups = [...new Set(vars.map((v) => v.group))];
  const options = (sel) => groups.map((g) => `<optgroup label="${f.esc(t(g))}">${vars.filter((v) => v.group === g).map((v) =>
    `<option value="${v.key}" ${v.key === sel ? "selected" : ""} ${v.n < 10 ? "disabled" : ""}>${f.esc(t(v.label))}${v.n < 10 ? ` (n=${v.n})` : ""}</option>`).join("")}</optgroup>`).join("");

  view.innerHTML = `
    <div class="filters lab-controls">
      ${seg("period", PERIODS, st.period)}
      <label class="field">${t("X variable")}<select class="input" id="lab-x">${options(st.x)}</select></label>
      <button class="btn lab-swap" id="lab-swap" type="button" title="${t("Swap X and Y")}" aria-label="${t("Swap X and Y")}"><svg viewBox="0 0 24 24"><path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/></svg></button>
      <label class="field">${t("Y variable")}<select class="input" id="lab-y">${options(st.y)}</select></label>
      <div class="field"><span>${t("Y lag")}</span>${seg("lag", LAGS.map((l) => [l, lagLabel(l)]), st.lag)}</div>
      <label class="toggle"><input type="checkbox" id="lab-active" ${st.active ? "checked" : ""}> ${t("Training days only")}</label>
    </div>
    <div class="lab-sentence" id="lab-sentence"></div>
    <div class="grid">
      <div class="span-8">${card({ title: t("Scatter plot"), sub: t("Each point is one day · least-squares line · means by quintile of X ± standard error"), body: `<div class="legend" id="lab-sc-leg"></div><div class="chart" id="lab-scatter" style="height:470px"></div>` })}</div>
      <div class="span-4 lab-side" id="lab-stats"></div>
      <div class="span-12">${card({ title: t("Both series over time"), sub: t("Standardized values (z-scores) over the period, Y shifted to line up with X"), actions: seg("smooth", SMOOTH, st.smooth), body: `<div class="legend" id="lab-ts-leg"></div><div class="chart" id="lab-ts"></div>` })}</div>
      <div class="span-7" id="lab-matrix-card"></div>
      <div class="span-5 lab-side" id="lab-discover"></div>
    </div>`;

  const xSel = view.querySelector("#lab-x"), ySel = view.querySelector("#lab-y");
  const startDate = () => (st.period === "all" ? undefined : f.isoDate(f.addDays(f.today(), -Number(st.period) + 1)));
  const syncUrl = () => {
    history.replaceState(null, "", `#/lab${qs({ x: st.x, y: st.y, lag: st.lag, p: st.period, a: st.active ? "1" : "" })}`);
  };
  const setLagUi = () => view.querySelectorAll('[data-seg="lag"] button').forEach((b) => b.classList.toggle("on", Number(b.dataset.v) === st.lag));

  let busy = 0;
  async function refresh() {
    const token = ++busy;
    syncUrl();
    sentence();
    view.classList.add("loading");
    const start = startDate();
    try {
      const [pair, disc, mat, series] = await Promise.all([
        api.get(`/api/lab/pair${qs({ x: st.x, y: st.y, lag: st.lag, start, active: st.active ? "true" : "" })}`),
        api.get(`/api/lab/discover${qs({ target: st.target || st.y, lag: st.lag, start })}`, { ttl: 30000 }),
        api.get(`/api/lab/matrix${qs({ keys: MATRIX_KEYS.filter((k) => meta[k]?.n >= 20).join(","), lag: st.lag, start })}`, { ttl: 30000 }),
        api.get(`/api/lab/series${qs({ keys: `${st.x},${st.y}`, start })}`, { ttl: 30000 }),
      ]);
      if (token !== busy) return;
      disposeCharts();
      drawScatter(pair);
      statsCard(pair, disc);
      drawSeries(series);
      drawMatrix(mat);
      discoverCard(disc);
    } catch (e) {
      console.error(e);
    } finally {
      if (token === busy) view.classList.remove("loading");
    }
  }

  // ---------------------------------------------------------------- plain-language framing
  function sentence() {
    const y = `<b>${f.esc(label(st.y))}</b>`, x = `<b>${f.esc(label(st.x))}</b>`;
    const nightY = NIGHT_GROUPS.includes(meta[st.y]?.group);
    let txt;
    if (st.lag === 0) {
      txt = t("Comparing {x} and {y} <b>on the same day D</b>.", { x, y });
      if (nightY) txt += ` <span class="muted">${t("The night dated D is the one before day D.")}</span>`;
    } else if (st.lag > 0) {
      txt = tn(st.lag, "Comparing {x} on day D with {y} measured <b>{n} day later</b> ({lag}).",
        "Comparing {x} on day D with {y} measured <b>{n} days later</b> ({lag}).", { x, y, lag: lagLabel(st.lag) });
      if (st.lag === 1 && nightY) txt += ` <span class="muted">${t("For sleep: the night that follows day D.")}</span>`;
    } else {
      txt = tn(-st.lag, "Comparing {x} on day D with {y} measured <b>{n} day earlier</b> ({lag}).",
        "Comparing {x} on day D with {y} measured <b>{n} days earlier</b> ({lag}).", { x, y, lag: lagLabel(st.lag) });
    }
    if (st.active) txt += ` <span class="muted">${t("Only days with a session are kept.")}</span>`;
    view.querySelector("#lab-sentence").innerHTML = txt;
  }

  // ---------------------------------------------------------------- scatter
  function drawScatter(pair) {
    const node = view.querySelector("#lab-scatter");
    const pts = pair.points || [];
    view.querySelector("#lab-sc-leg").innerHTML = pts.length
      ? `<span><i style="background:${C_POINT};border-radius:50%"></i>${t("Days (n={n})", { n: pts.length })}</span><span><i class="line" style="background:${T.text2}"></i>${t("Linear regression")}</span><span><i style="background:${T.text1};border-radius:50%"></i>${t("Quintile mean ± SE")}</span>`
      : "";
    if (pts.length < 5) { node.innerHTML = empty(t("Not enough days where both variables exist"), t("Try another period, lag or variables.")); return; }
    const xs = pts.map((p) => p[0]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    const series = [{
      name: "days", type: "scatter", data: pts, symbolSize: pts.length > 400 ? 5 : 7,
      itemStyle: { color: C_POINT, opacity: pts.length > 400 ? 0.4 : 0.6 }, emphasis: { itemStyle: { opacity: 1, borderColor: T.text1, borderWidth: 2 } },
    }];
    if (pair.fit) {
      series.push({ name: "fit", type: "line", silent: true, symbol: "none", color: T.text2, lineStyle: { width: 2 },
        data: [[x0, pair.fit.intercept + pair.fit.slope * x0], [x1, pair.fit.intercept + pair.fit.slope * x1]], z: 3 });
    }
    if (pair.bins?.length) {
      series.push({
        type: "custom", silent: true, z: 4,
        data: pair.bins.map((b) => [b.x, b.y - b.se, b.y + b.se]),
        renderItem: (p, a) => {
          const lo = a.coord([a.value(0), a.value(1)]), hi = a.coord([a.value(0), a.value(2)]);
          return { type: "group", children: [
            { type: "line", shape: { x1: lo[0], y1: lo[1], x2: hi[0], y2: hi[1] }, style: { stroke: T.text1, lineWidth: 1.5 } },
            { type: "line", shape: { x1: lo[0] - 5, y1: lo[1], x2: lo[0] + 5, y2: lo[1] }, style: { stroke: T.text1, lineWidth: 1.5 } },
            { type: "line", shape: { x1: hi[0] - 5, y1: hi[1], x2: hi[0] + 5, y2: hi[1] }, style: { stroke: T.text1, lineWidth: 1.5 } },
          ] };
        },
      });
      series.push({ name: "quintiles", type: "scatter", z: 5, symbolSize: 11, data: pair.bins.map((b) => [b.x, b.y, b.n, b.se]),
        itemStyle: { color: T.text1, borderColor: T.surface, borderWidth: 2 } });
    }
    chart(node, {
      animation: false,
      grid: { left: 58, right: 18, top: 16, bottom: 46 },
      tooltip: {
        trigger: "item",
        formatter: (p) => {
          if (p.seriesName === "quintiles") {
            return ttTitle(t("X quintile")) + ttRow(T.text1, f.num(p.data[1], 2), t("Mean {name}", { name: f.esc(short(st.y)) }), true)
              + `<div class="tt-row"><span>${t("Mean X")}</span><span class="tt-val">${f.num(p.data[0], 2)}</span><span>${t("· n={n} · SE {se}", { n: p.data[2], se: f.num(p.data[3], 2) })}</span></div>`;
          }
          const [x, y, d] = p.data;
          const title = st.lag ? t("{date} → Y on {ydate}", { date: f.dateDay(d), ydate: f.dateShort(f.isoDate(f.addDays(f.parseDate(d), st.lag))) }) : f.dateDay(d);
          return ttTitle(title) + ttRow(C_X, f.num(x, 2), f.esc(short(st.x)), true) + ttRow(C_Y, f.num(y, 2), f.esc(short(st.y)), true);
        },
      },
      xAxis: { type: "value", scale: true, name: t("{label} · day D", { label: `${label(st.x)}${unit(st.x)}` }), nameLocation: "middle", nameGap: 28, nameTextStyle: { color: T.text3 },
        splitLine: { lineStyle: { color: T.grid } }, axisLine: { lineStyle: { color: T.axis } } },
      yAxis: { type: "value", scale: true, name: `${label(st.y)}${unit(st.y)} · ${lagLabel(st.lag)}`, nameLocation: "middle", nameGap: 44, nameTextStyle: { color: T.text3 } },
      series,
    });
  }

  // ---------------------------------------------------------------- stats + lag profile
  function statsCard(pair, disc) {
    const s = pair.stats || {};
    const host = view.querySelector("#lab-stats");
    if (s.spearman == null) {
      host.innerHTML = card({ title: t("Statistics"), body: empty(t("Not enough data"), tn(s.n || 0, "n = {n} day in common.", "n = {n} days in common.")) });
      return;
    }
    const q = (disc || []).find((r) => r.key === st.x)?.q;
    const qNote = st.target && st.target !== st.y ? null : q;
    const warn = [];
    if (s.n < 30) warn.push(t("<b>Small sample</b> (n={n}): the estimate is unstable, widen the period.", { n: s.n }));
    if (s.p_spearman >= 0.05) warn.push(t("<b>Not significant</b> at the 5% level: this relationship could be due to chance."));
    if (sameFamily(st.x, st.y)) warn.push(t("<b>Related by construction</b>: these two variables are computed from one another."));
    const slope = pair.fit?.slope;
    const xStep = niceStep(pair.points.map((p) => p[0]));
    host.innerHTML = card({
      title: t("Statistics"),
      sub: `${short(st.x)} (${lagLabel(0)}) → ${short(st.y)} (${lagLabel(st.lag)})`,
      body: `
        <div class="lab-rho">
          <div><div class="eyebrow">${t("Spearman's rho")}</div><div class="hero-num">${f.signed(s.spearman, 2)}</div></div>
          <div class="rho-bar" aria-hidden="true"><span class="rho-mid"></span><span class="rho-fill" style="${s.spearman >= 0 ? "left:50%" : `right:50%`};width:${Math.abs(s.spearman) * 50}%;background:${s.spearman >= 0 ? T.pos : T.neg}"></span></div>
        </div>
        <div class="lab-strength">${strength(s.spearman)}</div>
        <dl class="kv lab-kv">
          <dt>${t("Days (n)")}</dt><dd>${f.num(s.n)}</dd>
          <dt>p (Spearman)</dt><dd>${pfmt(s.p_spearman)}</dd>
          <dt>${t("Pearson's r")}</dt><dd>${f.signed(s.pearson, 2)} <span class="muted">p ${pfmt(s.p_pearson)}</span></dd>
          ${qNote != null ? `<dt title="${t("Benjamini-Hochberg corrected across all variables tested against Y")}">${t("q (FDR, all variables vs Y)")}</dt><dd>${pfmt(qNote)}</dd>` : ""}
          ${slope != null ? `<dt>${t("Slope (OLS)")}</dt><dd>+${f.num(xStep, xStep < 1 ? 2 : 0)} ${f.esc(short(st.x))} → ${f.signed(slope * xStep, 2)} ${f.esc(unitText(st.y))}</dd>` : ""}
        </dl>
        ${warn.length ? `<div class="callout warn lab-warn">${warn.join("<br>")}</div>` : ""}
        <div class="lab-lagtitle">${t("Lag profile")} <span class="muted">${t("· rho by lag (click to choose)")}</span></div>
        <div class="chart short" id="lab-lags"></div>
        <p class="muted lab-caveat">${t("Correlation ≠ causation: the season, the training block or the weather can link two variables without one acting on the other.")}</p>`,
    });
    const lags = pair.lags || [];
    const maxAbs = Math.max(0.2, ...lags.map((l) => Math.abs(l.r || 0)));
    const lim = Math.min(1, Math.ceil(maxAbs * 10) / 10 + 0.1);
    const c = chart(host.querySelector("#lab-lags"), {
      animation: false,
      grid: { left: 36, right: 6, top: 14, bottom: 22 },
      tooltip: {
        formatter: (p) => {
          const l = lags[p.dataIndex];
          return ttTitle(t("Y at {lag}", { lag: lagLabel(l.lag) })) + ttRow(l.r >= 0 ? T.pos : T.neg, f.signed(l.r, 2), "ρ", true)
            + `<div class="tt-row"><span>p</span><span class="tt-val">${pfmt(l.p)}</span><span>· n=${l.n}</span></div>`;
        },
      },
      xAxis: { type: "category", data: lags.map((l) => lagLabel(l.lag)) },
      yAxis: { type: "value", min: -lim, max: lim, splitNumber: 2, axisLabel: { formatter: (v) => f.num(v, 1) } },
      series: [{
        type: "bar", barMaxWidth: 22,
        data: lags.map((l) => ({
          value: l.r,
          itemStyle: {
            color: (l.r || 0) >= 0 ? T.pos : T.neg, opacity: l.lag === st.lag ? 1 : 0.38,
            borderRadius: (l.r || 0) >= 0 ? [4, 4, 0, 0] : [0, 0, 4, 4],
          },
          label: l.lag === st.lag ? { show: true, position: (l.r || 0) >= 0 ? "top" : "bottom", color: T.text1, fontSize: 11, formatter: () => f.signed(l.r, 2) } : undefined,
        })),
        markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: T.axis, type: "solid", width: 1 }, data: [{ yAxis: 0 }] },
      }],
    });
    c?.on("click", (p) => { st.lag = lags[p.dataIndex].lag; setLagUi(); refresh(); });
  }

  // ---------------------------------------------------------------- time series (z-scores, one axis)
  function drawSeries(rows) {
    const node = view.querySelector("#lab-ts");
    if (!rows.length) { node.innerHTML = empty(t("No data for this period")); return; }
    const w = Number(st.smooth);
    const roll = (arr) => arr.map((_, i) => {
      const s = arr.slice(Math.max(0, i - w + 1), i + 1).filter(f.isNum);
      return s.length >= Math.ceil(w / 2) ? s.reduce((a, b) => a + b, 0) / s.length : null;
    });
    const z = (arr) => {
      const s = arr.filter(f.isNum);
      if (s.length < 3) return arr.map(() => null);
      const m = s.reduce((a, b) => a + b, 0) / s.length;
      const sdv = Math.sqrt(s.reduce((a, b) => a + (b - m) ** 2, 0) / (s.length - 1)) || 1;
      return arr.map((v) => (f.isNum(v) ? (v - m) / sdv : null));
    };
    const xv = rows.map((r) => r[st.x]);
    // Y(D + lag) plotted at D
    const yv = rows.map((_, i) => rows[i + st.lag]?.[st.y] ?? null);
    const xs = z(roll(xv)), ys = z(roll(yv));
    view.querySelector("#lab-ts-leg").innerHTML = `<span><i class="line" style="background:${C_X}"></i>X · ${f.esc(label(st.x))}</span><span><i class="line" style="background:${C_Y}"></i>Y · ${f.esc(label(st.y))}${st.lag ? ` <span class="muted">${t("({lag}, shifted)", { lag: lagLabel(st.lag) })}</span>` : ""}</span>`;
    chart(node, {
      animation: false,
      grid: { left: 40, right: 14, top: 10, bottom: 28 },
      tooltip: {
        trigger: "axis",
        formatter: (ps) => {
          const i = ps[0].dataIndex;
          return ttTitle(f.dateDay(rows[i].date)) + ttRow(C_X, f.num(xv[i], 2), `${f.esc(short(st.x))} (z ${f.signed(xs[i], 1)})`)
            + ttRow(C_Y, f.num(yv[i], 2), `${f.esc(short(st.y))} ${lagLabel(st.lag)} (z ${f.signed(ys[i], 1)})`);
        },
      },
      xAxis: { type: "category", data: rows.map((r) => r.date), axisLabel: { formatter: (v) => f.dateShort(v), hideOverlap: true } },
      yAxis: { type: "value", name: "z", nameTextStyle: { color: T.text3, align: "right" }, splitNumber: 4 },
      series: [
        { name: "X", type: "line", data: xs, color: C_X, connectNulls: false, lineStyle: { width: w === 1 ? 1 : 2 } },
        { name: "Y", type: "line", data: ys, color: C_Y, connectNulls: false, lineStyle: { width: w === 1 ? 1 : 2 },
          markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: T.axis, type: "solid", width: 1 }, data: [{ yAxis: 0 }] } },
      ],
    });
  }

  // ---------------------------------------------------------------- correlation matrix
  function drawMatrix(mat) {
    const host = view.querySelector("#lab-matrix-card");
    const keys = mat.keys || [];
    host.innerHTML = card({
      title: t("Correlation matrix"),
      sub: st.lag === 0 ? t("Spearman's ρ, same day · pale cells = not significant (p ≥ 0.05) · click a cell to explore it")
        : t("Spearman's ρ · row = X on day D, column = Y at {lag} · pale cells = p ≥ 0.05", { lag: lagLabel(st.lag) }),
      body: keys.length < 2 ? empty(t("Not enough variables with data"))
        : `<div class="chart" id="lab-matrix" style="height:${Math.max(320, keys.length * 34 + 90)}px"></div>
           <div class="lab-divleg"><span class="muted">−1</span><i style="background:linear-gradient(90deg, ${T.neg}, ${T.mid}, ${T.pos})"></i><span class="muted">+1</span><span class="muted">${t("negative · zero · positive")}</span></div>`,
    });
    if (keys.length < 2) return;
    const idx = Object.fromEntries(keys.map((k, i) => [k, i]));
    const n = keys.length;
    const node = host.querySelector("#lab-matrix");
    const cellW = (node.clientWidth - 110) / n;
    const data = mat.cells.map((c) => {
      const sig = c.p != null && c.p < 0.05;
      return {
        value: [idx[c.y], n - 1 - idx[c.x], c.r, c.p, c.n],
        itemStyle: { opacity: c.x === c.y ? 0.25 : sig ? 1 : 0.32, borderColor: T.surface, borderWidth: 2 },
        label: { color: c.r != null && Math.abs(c.r) > 0.45 && sig ? "#fff" : T.text2 },
      };
    });
    const c = chart(node, {
      animation: false,
      grid: { left: 104, right: 6, top: 6, bottom: 76 },
      tooltip: {
        formatter: (p) => {
          const [xi, yi, r, pv, nn] = p.data.value;
          const kx = keys[n - 1 - yi], ky = keys[xi];
          return ttTitle(`${f.esc(short(kx))} (${lagLabel(0)}) × ${f.esc(short(ky))} (${lagLabel(st.lag)})`) + ttRow(r >= 0 ? T.pos : T.neg, f.signed(r, 2), "ρ", true)
            + `<div class="tt-row"><span>p</span><span class="tt-val">${pfmt(pv)}</span><span>· n=${nn}</span></div>`
            + (sameFamily(kx, ky) && kx !== ky ? `<div class="tt-row muted">${t("related by construction")}</div>` : "");
        },
      },
      xAxis: { type: "category", data: keys.map(short), axisLabel: { rotate: 45, interval: 0, color: T.text2, fontSize: 11 }, splitLine: { show: false }, axisLine: { show: false } },
      yAxis: { type: "category", data: keys.map(short).reverse(), axisLabel: { interval: 0, color: T.text2, fontSize: 11 }, splitLine: { show: false }, axisLine: { show: false } },
      visualMap: { show: false, min: -1, max: 1, dimension: 2, inRange: { color: [T.neg, T.mid, T.pos] } },
      series: [{
        type: "heatmap", data,
        label: { show: cellW >= 34, fontSize: 10, formatter: (p) => (p.data.value[2] == null || p.data.value[0] === n - 1 - p.data.value[1] ? "" : f.num(p.data.value[2], 2)) },
        emphasis: { itemStyle: { borderColor: T.text1, borderWidth: 2 } },
      }],
    });
    c?.on("click", (p) => {
      const kx = keys[n - 1 - p.data.value[1]], ky = keys[p.data.value[0]];
      if (kx === ky) return;
      st.x = kx; st.y = ky; xSel.value = kx; ySel.value = ky;
      refresh();
      view.querySelector(".lab-sentence").scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  // ---------------------------------------------------------------- discovery
  function discoverCard(disc) {
    const host = view.querySelector("#lab-discover");
    const target = st.target || st.y;
    const rows = (disc || []).filter((r) => r.n >= 20 && (st.showDerived || !sameFamily(r.key, target)));
    const top = rows.slice(0, 14);
    const tOptions = groups.map((g) => `<optgroup label="${f.esc(t(g))}">${vars.filter((v) => v.group === g).map((v) =>
      `<option value="${v.key}" ${v.key === target ? "selected" : ""} ${v.n < 10 ? "disabled" : ""}>${f.esc(t(v.label))}</option>`).join("")}</optgroup>`).join("");
    host.innerHTML = card({
      title: t("Discovery"),
      sub: t("Variables most related to the target (X on day D, target at {lag}) · q = Benjamini-Hochberg adjusted p", { lag: lagLabel(st.lag) }),
      actions: `<select class="input" id="lab-target" aria-label="${t("Target variable")}">${tOptions}</select>`,
      body: `
        <label class="toggle lab-derived"><input type="checkbox" id="lab-derived" ${st.showDerived ? "checked" : ""}> ${t("Include variables related by construction")}</label>
        ${top.length ? `<div class="disc-list">${top.map((r) => {
          const sig = r.q < 0.05;
          return `<button type="button" class="disc-row ${sig ? "" : "ns"}" data-key="${r.key}" data-tip="${f.esc(`<b>${f.signed(r.r, 2)}</b> ρ · p ${pfmt(r.p)} · q ${pfmt(r.q)} · n=${r.n}<br>${t("Click to explore it as X")}`)}">
            <span class="disc-name">${f.esc(label(r.key))}</span>
            <span class="disc-bar"><span class="rho-mid"></span><span class="rho-fill" style="${r.r >= 0 ? "left:50%" : "right:50%"};width:${Math.abs(r.r) * 50}%;background:${r.r >= 0 ? T.pos : T.neg}"></span></span>
            <span class="disc-r num">${f.signed(r.r, 2)}</span>
            <span class="disc-q num">${sig ? `q ${pfmt(r.q)}` : "n.s."}</span>
          </button>`;
        }).join("")}</div>` : empty(t("No usable variable"))}
        <p class="muted lab-caveat">${t("With ~{n} tests, a few “significant” links show up by chance: the q-value accounts for that. Pale rows = q ≥ 0.05.", { n: f.num((disc || []).length) })}</p>`,
    });
    host.querySelector("#lab-target").addEventListener("change", (e) => { st.target = e.target.value; refresh(); });
    host.querySelector("#lab-derived").addEventListener("change", (e) => { st.showDerived = e.target.checked; discoverCard(disc); });
    host.querySelectorAll(".disc-row").forEach((b) => b.addEventListener("click", () => {
      st.x = b.dataset.key; xSel.value = st.x;
      if (st.target && st.target !== st.y) { st.y = st.target; ySel.value = st.y; }
      refresh();
      view.querySelector(".lab-sentence").scrollIntoView({ behavior: "smooth", block: "start" });
    }));
  }

  // ---------------------------------------------------------------- controls
  onSeg(view, "period", (v) => { st.period = v; refresh(); });
  onSeg(view, "lag", (v) => { st.lag = Number(v); refresh(); });
  onSeg(view, "smooth", (v) => { st.smooth = v; refresh(); });
  xSel.addEventListener("change", () => { st.x = xSel.value; refresh(); });
  ySel.addEventListener("change", () => { st.y = ySel.value; st.target = null; refresh(); });
  view.querySelector("#lab-active").addEventListener("change", (e) => { st.active = e.target.checked; refresh(); });
  view.querySelector("#lab-swap").addEventListener("click", () => {
    [st.x, st.y] = [st.y, st.x]; xSel.value = st.x; ySel.value = st.y; st.target = null; refresh();
  });
  await refresh();
}

// A round step (~1/5 of the x range) to express the OLS slope in human units
function niceStep(xs) {
  const v = xs.filter(f.isNum);
  if (!v.length) return 1;
  const span = (Math.max(...v) - Math.min(...v)) / 5 || 1;
  const p = 10 ** Math.floor(Math.log10(span));
  const m = span / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}
