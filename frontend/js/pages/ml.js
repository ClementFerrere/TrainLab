// ML predictions — what your data can predict, honestly evaluated on a held-out test period.
import { api } from "../api.js";
import { t, tn } from "../i18n.js";
import { T, ttRow, ttTitle } from "../theme.js";
import { card, chart, empty, seg, onSeg, status } from "../ui.js";
import * as f from "../fmt.js";

const TARGETS = [["hrv", t("HRV")], ["sleep_score", t("Sleep")], ["resting_hr", t("Resting HR")]];
// Feel classes as sent by the backend (keys of next_feel.proba, values of the experiment's `classes`).
const FEEL_ORDER = ["Below", "Normal", "Above"];
const FEEL_LABELS = { Below: t("Below"), Normal: t("Normal"), Above: t("Above") };
const FEEL_COLORS = { Below: T.neg, Normal: T.mid, Above: T.pos };
const MODEL_NAMES = { ridge: t("Ridge"), rf: t("Random forest"), gbm: t("Gradient boosting"), ens: t("Ensemble Ridge + forest"), logit: t("Logistic regression") };

export async function render(view, { setActions }) {
  view.innerHTML = card({ body: empty(t("Training the models…"), t("First run: about 1 minute, then it's instant (recomputed after each sync).")) });
  let exp, now;
  try {
    [exp, now] = await Promise.all([api.get("/api/ml/experiments"), api.get("/api/ml/now")]);
  } catch (e) {
    view.innerHTML = card({ body: empty(t("Not enough data"), f.esc(e.message)) });
    return;
  }
  setActions(`<span class="chip">${t("Test: {from} → {to}", {
    from: `${f.dateShort(exp.hrv.test_from)} ${exp.hrv.test_from.slice(0, 4)}`,
    to: `${f.dateShort(exp.hrv.test_to)} ${exp.hrv.test_to.slice(0, 4)}`,
  })}</span>`);
  view.innerHTML = `
    <div class="grid">
      <div class="span-8">${tonightCard(now.tonight, exp)}</div>
      <div class="span-4">${feelNowCard(now.next_feel, exp.feel_before)}</div>
      <div class="span-12">${scoreboardCard(exp)}</div>
      <div class="span-7">${card({ title: t("Predicted vs actual over the test period"), sub: t("Never seen during training · the model predicts the deviation from your 7-night average"),
        actions: seg("mlt", TARGETS, "hrv"), body: `<div class="legend" id="ml-ts-legend"></div><div id="ml-ts" class="chart" style="height:300px"></div><div class="ml-foot" id="ml-ts-foot"></div>` })}</div>
      <div class="span-5">${card({ title: t("What drives the prediction"), sub: t("Permutation importance on the test set: error added when the variable is shuffled"),
        body: `<div id="ml-imp" class="chart" style="height:330px"></div>` })}</div>
      <div class="span-6">${feelCard(exp)}</div>
      <div class="span-6">${card({ title: t("Measured effects on your night"), sub: t("Deviation from your 7-night average depending on the day · mean ± 95% CI · descriptive, not causal"),
        actions: seg("mle", TARGETS, "hrv"), body: `<div id="ml-eff" class="chart" style="height:300px"></div><div class="ml-foot" id="ml-eff-foot"></div>` })}</div>
      <div class="span-12">${alertCard(exp.hrv_low)}</div>
      <div class="span-12">${methodCard()}</div>
    </div>`;

  const drawTarget = (key) => { drawTestSeries(exp[key]); drawImportance(exp[key]); };
  drawTarget("hrv");
  onSeg(view, "mlt", drawTarget);
  drawFeelCharts(exp);
  drawEffects(exp.effects, "hrv");
  onSeg(view, "mle", (key) => drawEffects(exp.effects, key));
}

// ---------------------------------------------------------------- helpers
const fmtVal = (key, v) => (key === "resting_hr" ? f.num(v) : f.num(v));
const unitOf = (key) => ({ hrv: "ms", sleep_score: "", resting_hr: "bpm" })[key];
// 0.42 -> "42%" (en) / "42 %" (fr)
const pct = (v) => t("{n}%", { n: f.num(v * 100) });
// p-values: two significant digits, "< 0.001" below that
const pText = (p) => (p < 0.001 ? `p < ${(0.001).toLocaleString(f.locale)}` : `p = ${p.toLocaleString(f.locale, { maximumSignificantDigits: 2 })}`);
function verdictReg(e) {
  if (e.skill >= 0.03) return status("good", t("Beats your 7-day average by {pct}", { pct: pct(e.skill) }));
  if (e.skill > -0.01) return status("neutral", t("No better than your 7-day average"));
  return status("warning", t("Worse than your 7-day average"));
}
function verdictClf(e) {
  return e.skill >= 0.03 ? status("good", t("+{pts} pts vs best baseline", { pts: f.num(e.skill * 100) })) : status("neutral", t("No better than the baseline"));
}

// ---------------------------------------------------------------- tonight
function tonightCard(tonight, exp) {
  if (!tonight || !tonight.hrv) return card({ title: t("Tonight"), body: empty(t("No data yet today")) });
  const tile = (key, label) => {
    const p = tonight[key];
    const diff = p.baseline != null ? p.pred - p.baseline : null;
    const drivers = (p.drivers || []).filter((d) => Math.abs(d.effect) >= (key === "resting_hr" ? 0.1 : 0.3)).slice(0, 3);
    return `<div class="ml-tile">
      <div class="eyebrow">${label}</div>
      <div class="ml-pred">${fmtVal(key, p.pred)}<small>${unitOf(key)}</small></div>
      <div class="muted small">${t("range {lo}–{hi} · your 7-night average {avg}", { lo: fmtVal(key, p.range[0]), hi: fmtVal(key, p.range[1]), avg: p.baseline != null ? fmtVal(key, p.baseline) : "–" })}</div>
      ${diff != null ? `<div class="ml-diff">${t("{diff} vs your average", { diff: `${f.signed(diff, 1)} ${unitOf(key)}` })}</div>` : ""}
      <div class="ml-drivers">${drivers.map((d) => `<div class="ml-drv"><span>${f.esc(t(d.label))}</span><b class="num">${f.signed(d.effect, 1)}</b></div>`).join("") || `<div class="muted small">${t("No standout factor today")}</div>`}</div>
      <div class="ml-verdict">${verdictReg(exp[key])}</div>
    </div>`;
  };
  return card({
    title: t("Tonight"), sub: t("Forecast for the coming night (waking up {date}) · using today's data so far", { date: f.dateLong(tonight.for_night) }),
    body: `<div class="ml-tiles">${tile("hrv", t("Expected HRV"))}${tile("sleep_score", t("Sleep score"))}${tile("resting_hr", t("Resting HR tomorrow"))}</div>
      <p class="ml-note">${t("The “factors” show how much each variable moves the forecast compared with a typical day from your last 4 weeks.")}</p>`,
  });
}

function feelNowCard(nf, e) {
  if (!nf || !nf.proba) return card({ title: t("Your next run"), body: empty(t("Not enough rated sessions")) });
  const bar = FEEL_ORDER.map((k) => `<span style="width:${(nf.proba[k] || 0) * 100}%;background:${FEEL_COLORS[k]}" data-tip="${f.esc(`<b>${pct(nf.proba[k] || 0)}</b> ${FEEL_LABELS[k]}`)}"></span>`).join("");
  const best = FEEL_ORDER.reduce((a, b) => ((nf.proba[a] || 0) >= (nf.proba[b] || 0) ? a : b));
  return card({
    title: t("Your next run"), sub: t("Likely feel if you head out now (~{min} min run)", { min: f.num(nf.assumed.duration_min) }),
    body: `<div class="ml-pred sm">${FEEL_LABELS[best]}</div>
      <div class="ml-probbar">${bar}</div>
      <div class="legend">${FEEL_ORDER.map((k) => `<span><i style="background:${FEEL_COLORS[k]}"></i>${FEEL_LABELS[k]} ${pct(nf.proba[k] || 0)}</span>`).join("")}</div>
      <p class="ml-note">${t("“Below” = very weak / weak, “Above” = strong / very strong on your watch. Model: {model}.", { model: MODEL_NAMES[nf.model] || nf.model })}</p>
      <div class="ml-verdict">${verdictClf(e)}</div>`,
  });
}

// ---------------------------------------------------------------- scoreboard
function scoreboardCard(exp) {
  const row = (name, metric, base, model, verdict, n, chosen) => `<tr><td><b>${name}</b><div class="muted small">${n}</div></td><td>${metric}</td>
    <td class="r num">${base}</td><td class="r num"><b>${model}</b><div class="muted small">${chosen}</div></td><td>${verdict}</td></tr>`;
  const regRow = (key) => {
    const e = exp[key];
    const best = e.models.find((m) => m.key === e.chosen);
    const bl = Math.min(...e.baselines.map((b) => b.mae));
    return row(t(e.label), t("Mean absolute error ({unit})", { unit: unitOf(key) || t("points") }), f.num(bl, 2), f.num(best.mae, 2), verdictReg(e),
      t("{train} training nights · {test} test nights", { train: e.n_train, test: e.n_test }), MODEL_NAMES[e.chosen] || e.chosen);
  };
  const clfRow = (key) => {
    const e = exp[key];
    const best = e.models.find((m) => m.key === e.chosen);
    const bl = Math.max(...e.baselines.map((b) => b.bacc));
    return row(t(e.label), t("Balanced accuracy (3 classes, chance = 33%)"), pct(bl), pct(best.bacc), verdictClf(e),
      t("{train} rated sessions · {test} test sessions", { train: e.n_train, test: e.n_test }), MODEL_NAMES[e.chosen] || e.chosen);
  };
  const a = exp.hrv_low;
  const bestA = a.models.reduce((x, y) => ((x.auc || 0) >= (y.auc || 0) ? x : y));
  const blA = Math.max(...a.baselines.map((b) => b.auc || 0));
  const verdictA = bestA.auc - blA >= 0.05 ? status("good", t("+{auc} AUC", { auc: f.num(bestA.auc - blA, 2) })) : status("neutral", t("No better"));
  return card({
    title: t("What we can predict (or not)"), sub: t("Score on the test period, never seen during training · compared with the best naive forecast"),
    body: `<div class="table-wrap"><table class="data ml-score"><thead><tr><th>${t("Target")}</th><th>${t("Metric")}</th><th class="r">${t("Naive baseline")}</th><th class="r">${t("Best model")}</th><th>${t("Verdict")}</th></tr></thead><tbody>
      ${regRow("hrv")}${regRow("sleep_score")}${regRow("resting_hr")}${clfRow("feel_before")}${clfRow("feel_after")}
      ${row(t(a.label), t("AUC (0.5 = chance)"), f.num(blA, 2), f.num(bestA.auc, 2), verdictA, t("{pct} of nights · {test} test nights", { pct: pct(a.rate), test: a.n_test }), t(bestA.label))}
    </tbody></table></div>`,
  });
}

// ---------------------------------------------------------------- charts
function drawTestSeries(e) {
  const s = e.test_series;
  document.getElementById("ml-ts-legend").innerHTML = `<span><i class="pf-key dot" style="background:${T.text1}"></i>${t("Actual")}</span><span><i class="line" style="background:${T.seq[6]}"></i>${t("Predicted")}</span><span><i class="line" style="background:${T.text3}"></i>${t("7-night average (baseline)")}</span>`;
  const best = e.models.find((m) => m.key === e.chosen);
  document.getElementById("ml-ts-foot").innerHTML = t("Selected model (cross-validation on the training set): <b>{model}</b> · MAE {mae} vs {base} for the baseline · correlation of predicted/actual deviations {corr}", {
    model: MODEL_NAMES[e.chosen], mae: f.num(best.mae, 2), base: f.num(Math.min(...e.baselines.map((b) => b.mae)), 2), corr: f.num(best.dev_corr, 2),
  });
  chart("#ml-ts", {
    animation: false, grid: { left: 44, right: 14, top: 12, bottom: 28 },
    tooltip: { trigger: "axis", formatter: (ps) => ttTitle(f.dateLong(s[ps[0].dataIndex].date)) + ps.map((p) => ttRow(p.color, f.num(p.value[1], 1), p.seriesName.toLowerCase())).join("") },
    xAxis: { type: "time", axisLabel: { formatter: (v) => f.dateShort(f.isoDate(new Date(v))) } },
    yAxis: { type: "value", scale: true },
    series: [
      { name: t("7-night average"), type: "line", showSymbol: false, data: s.map((r) => [r.date, r.baseline]), color: T.text3, lineStyle: { width: 1.5, color: T.text3 } },
      { name: t("Predicted"), type: "line", showSymbol: false, data: s.map((r) => [r.date, r.pred]), color: T.seq[6], lineStyle: { width: 2, color: T.seq[6] } },
      { name: t("Actual"), type: "scatter", symbolSize: 5, data: s.map((r) => [r.date, r.actual]), color: T.text1, itemStyle: { color: T.text1, opacity: 0.8 } },
    ],
  });
}

function drawImportance(e) {
  const imp = [...e.importance].reverse();
  chart("#ml-imp", {
    animation: false, grid: { left: 210, right: 30, top: 6, bottom: 24 },
    tooltip: { formatter: (p) => ttRow(T.seq[5], `+${f.num(imp[p.dataIndex].importance, 2)}`, t("{label} (added error)", { label: f.esc(t(imp[p.dataIndex].label)) }), true) },
    xAxis: { type: "value", axisLabel: { formatter: (v) => f.num(v, 1) } },
    yAxis: { type: "category", data: imp.map((i) => t(i.label)), axisLabel: { color: T.text2, fontSize: 11, width: 200, overflow: "truncate" } },
    series: [{ type: "bar", barMaxWidth: 14, data: imp.map((i) => Math.max(0, i.importance)), color: T.seq[5], itemStyle: { borderRadius: [0, 4, 4, 0] } }],
  });
}

function feelCard(exp) {
  const e = exp.feel_after, b = exp.feel_before;
  return card({
    title: t("Your feel (watch rating)"), sub: t("Grouped classes: below (very weak/weak) · normal · above (strong/very strong)"),
    actions: seg("mlf", [["after", t("After the session")], ["before", t("Before you start")]], "after"),
    body: `<div class="ml-feel"><div id="ml-cm" class="chart" style="height:250px"></div><div id="ml-bacc" class="chart" style="height:250px"></div></div>
      <p class="ml-note">${t("“Before you start” only uses your morning signals, your load and your rating history ({bacc} balanced accuracy).", { bacc: pct(b.models.find((m) => m.key === b.chosen).bacc) })}
      ${t("“After the session” adds HR, training effect, pace… but never your RPE ({bacc}).", { bacc: pct(e.models.find((m) => m.key === e.chosen).bacc) })}
      ${t("Your rating distribution: {counts}.", { counts: Object.entries(e.class_counts).map(([k, v]) => `${t(k)} ${v}`).join(" · ") })}</p>`,
  });
}

function drawFeelCharts(exp) {
  const draw = (key) => {
    const e = exp[key];
    const labels = FEEL_ORDER.map((k) => FEEL_LABELS[k]);
    const cm = e.confusion;
    const rows = cm.map((r) => r.reduce((a, b) => a + b, 0));
    const data = [];
    cm.forEach((r, i) => r.forEach((v, j) => data.push([j, i, rows[i] ? v / rows[i] : 0, v])));
    chart("#ml-cm", {
      animation: false, grid: { left: 82, right: 10, top: 26, bottom: 36 },
      title: { text: t("Actual (rows) → predicted (columns)"), left: "center", top: 0, textStyle: { color: T.text3, fontSize: 11, fontWeight: 400 } },
      tooltip: { formatter: (p) => ttTitle(t("actual {actual} → predicted {pred}", { actual: labels[p.data[1]], pred: labels[p.data[0]] }))
        + ttRow(T.seq[6], tn(p.data[3], "{n} session", "{n} sessions"), t("{pct} of the row", { pct: pct(p.data[2]) }), true) },
      xAxis: { type: "category", data: labels, axisLabel: { color: T.text2, fontSize: 10, interval: 0 } },
      yAxis: { type: "category", data: labels, inverse: true, axisLabel: { color: T.text2, fontSize: 11, interval: 0 } },
      visualMap: { show: false, min: 0, max: 1, inRange: { color: [T.surface2, T.seq[3], T.seq[7]] } },
      series: [{ type: "heatmap", data, label: { show: true, formatter: (p) => pct(p.data[2]), color: T.text1, fontSize: 11 },
                 itemStyle: { borderColor: T.surface, borderWidth: 3 } }],
    });
    const items = [...e.baselines.map((x) => ({ name: t(x.label), v: x.bacc, base: true })), ...e.models.map((m) => ({ name: t(m.label), v: m.bacc, chosen: m.key === e.chosen }))];
    chart("#ml-bacc", {
      animation: false, grid: { left: 150, right: 44, top: 26, bottom: 24 },
      title: { text: t("Balanced accuracy on the test set"), left: "center", top: 0, textStyle: { color: T.text3, fontSize: 11, fontWeight: 400 } },
      tooltip: { formatter: (p) => ttRow(T.seq[6], pct(p.value), f.esc(items[p.dataIndex].name), true) },
      xAxis: { type: "value", min: 0, max: 1, interval: 0.5, axisLabel: { formatter: (v) => pct(v) } },
      yAxis: { type: "category", data: items.map((x) => x.name), inverse: true, axisLabel: { color: T.text2, fontSize: 11, width: 140, overflow: "truncate" } },
      series: [{ type: "bar", barMaxWidth: 14, label: { show: true, position: "right", color: T.text2, fontSize: 11, formatter: (p) => pct(p.value) },
                 data: items.map((x) => ({ value: x.v, itemStyle: { color: x.base ? T.text3 : x.chosen ? T.seq[7] : T.seq[3], borderRadius: [0, 4, 4, 0] } })),
                 markLine: { silent: true, symbol: "none", label: { formatter: t("chance"), color: T.text3, fontSize: 10 }, lineStyle: { color: T.text3, type: "solid", width: 1 }, data: [{ xAxis: 1 / 3 }] } }],
    });
  };
  draw("feel_after");
  onSeg(document, "mlf", (v) => draw(v === "after" ? "feel_after" : "feel_before"));
}

function drawEffects(effects, target) {
  const rows = effects.filter((e) => e.target === target).sort((a, b) => a.shift - b.shift);
  const unit = unitOf(target);
  const sig = rows.filter((r) => r.p < 0.05);
  document.getElementById("ml-eff-foot").innerHTML = sig.length
    ? t("Significant (p &lt; 0.05): {list}", { list: sig.map((r) => `${f.esc(t(r.label).toLowerCase())} ${f.signed(r.shift, 1)} ${unit}`).join(" · ") })
    : t("No significant effect for this target.");
  chart("#ml-eff", {
    animation: false, grid: { left: 230, right: 24, top: 8, bottom: 28 },
    tooltip: { formatter: (p) => {
      const r = rows[p.dataIndex];
      return ttTitle(f.esc(t(r.label))) + ttRow(r.shift >= 0 ? T.pos : T.neg, `${f.signed(r.shift, 2)} ${unit}`, t("95% CI [{lo}, {hi}]", { lo: f.signed(r.ci[0], 1), hi: f.signed(r.ci[1], 1) }), true)
        + `<div class="tt-row muted">${pText(r.p)} · ${tn(r.n, "{n} night", "{n} nights")}</div>`;
    } },
    xAxis: { type: "value", axisLabel: { formatter: (v) => f.signed(v, 0) } },
    yAxis: { type: "category", data: rows.map((r) => t(r.label)), axisLabel: { color: T.text2, fontSize: 11, width: 220, overflow: "truncate" } },
    series: [
      { type: "custom", renderItem: (params, api) => {
        const lo = api.coord([api.value(1), api.value(0)]), hi = api.coord([api.value(2), api.value(0)]);
        return { type: "line", shape: { x1: lo[0], y1: lo[1], x2: hi[0], y2: hi[1] }, style: { stroke: T.text3, lineWidth: 2 } };
      }, data: rows.map((r, i) => [i, r.ci[0], r.ci[1]]), encode: { x: [1, 2], y: 0 }, silent: true },
      { type: "scatter", symbolSize: 11, data: rows.map((r, i) => ({ value: [r.shift, i], itemStyle: { color: r.p < 0.05 ? (r.shift >= 0 ? T.pos : T.neg) : T.text3, borderColor: T.surface, borderWidth: 2 } })),
        markLine: { silent: true, symbol: "none", label: { show: false }, lineStyle: { color: T.axis, type: "solid" }, data: [{ xAxis: 0 }] } },
    ],
  });
}

// ---------------------------------------------------------------- alert & method
function alertCard(a) {
  const items = [...a.baselines.map((b) => ({ ...b, base: true })), ...a.models];
  return card({
    title: t("“Low HRV tonight” alert"), sub: t("Predict whether tonight's HRV will drop below your balanced range (happens on {pct} of nights)", { pct: pct(a.rate) }),
    body: `<div class="ml-auc">${items.map((x) => `<div class="ml-aucrow"><span>${f.esc(t(x.label))}</span>
      <div class="ml-aucbar"><div style="width:${Math.max(0, ((x.auc || 0.5) - 0.5) / 0.5) * 100}%;background:${x.base ? T.text3 : T.seq[6]}"></div></div><b class="num">${x.auc != null ? f.num(x.auc, 2) : "–"}</b></div>`).join("")}</div>
      <p class="ml-note">${t("AUC = probability that the model ranks a “low” night above a normal one (0.5 = chance, 1 = perfect). The bar starts at 0.5.")}</p>`,
  });
}

function methodCard() {
  return card({
    title: t("How it's evaluated"), body: `<ul class="ml-method">
      <li>${t("<b>No information leakage</b>: each prediction only uses what is known beforehand (the evening for the night, the morning and your load for the feel). Garmin's “whole-day” signals (stress, Body Battery) run until midnight and contain the start of the night being predicted: including them gives a false improvement (an ablation shows it), so they are excluded.")}</li>
      <li>${t("<b>Chronological split</b>: training on the past, testing on the most recent 25%, with a 7-day gap.")}</li>
      <li>${t("<b>Model selection</b> by time-series cross-validation on the training set only (Ridge, random forest, gradient boosting, ensemble), then a single score on the test set.")}</li>
      <li>${t("<b>Target = deviation from your 7-night average</b>: your HRV level drifts over months and trees don't extrapolate, so we predict “better or worse than usual”.")}</li>
      <li>${t("<b>Naive baselines</b>: “same as the day before”, “7-night average”, “majority class”, “same as your last session” — a model is only useful if it beats them.")}</li>
    </ul>`,
  });
}
