// Settings & sources — Garmin / Strava connections, physiological settings, goals, privacy.
import { api } from "../api.js";
import { t } from "../i18n.js";
import { card, status, el } from "../ui.js";
import * as f from "../fmt.js";

const SPORT_OPTS = [["run", t("Run")], ["trail", t("Trail")], ["triathlon", t("Triathlon")], ["bike", t("Bike")], ["swim", t("Swim")]];
const GARMIN_KEY_URL = "https://connect.garmin.com/app/settings/personalApiToken";

export async function render(view, { query }) {
  let timer = null;
  const draw = async () => {
    const [st, settings, goals] = await Promise.all([api.get("/api/status"), api.get("/api/settings"), api.get("/api/goals")]);
    view.innerHTML = `
      ${query.strava === "ok" ? `<div class="callout">${status("good", t("Strava connected"))} ${t("The enrichment of the last 7 days is starting.")}</div>` : ""}
      ${query.strava === "error" || query.strava === "denied" ? `<div class="callout warn">${status("warning", t("Strava connection cancelled or denied"))}</div>` : ""}
      ${st.demo ? `<div class="callout warn">${status("warning", t("Demo mode"))} ${t("The data shown is synthetic. Run <code>run.py</code> without <code>SPORT_DEMO=1</code> to use your real data.")}</div>` : ""}
      <div class="grid">
        <div class="span-6">${garminCard(st)}</div>
        <div class="span-6">${stravaCard(st)}</div>
        <div class="span-5">${physioCard(settings)}</div>
        <div class="span-7">${goalsCard(goals)}</div>
        <div class="span-12">${privacyCard()}</div>
      </div>`;
    bind(view, draw);
  };
  await draw();
  // live progress while a sync is running
  timer = setInterval(async () => {
    try {
      const st = await api.get("/api/status");
      const box = view.querySelector("#garmin-live");
      if (box) box.innerHTML = garminLive(st.garmin);
    } catch { /* server restarting */ }
  }, 3000);
  return () => clearInterval(timer);
}

// ---------------------------------------------------------------- Garmin
function garminLive(g) {
  const s = g.sync || {};
  const lvl = s.phase === "error" ? "critical" : s.phase === "paused" ? "warning" : s.running ? "neutral" : "good";
  const pct = s.todo ? Math.round((s.done / s.todo) * 100) : 0;
  const resume = s.waiting_until ? ` · ${f.esc(t("resuming at {time}", { time: f.clock(s.waiting_until.slice(11, 16)) }))}` : "";
  return `
    <div class="sync-live">
      ${status(lvl, s.running ? t("Sync in progress") : s.phase === "error" ? t("Error") : s.phase === "paused" ? t("Paused") : t("Up to date"))}
      <span class="muted">${f.esc(t(s.message, s.args))}${resume}</span>
    </div>
    ${s.running && s.todo ? `<div class="progress"><div style="width:${pct}%"></div></div>` : ""}
    <dl class="kv" style="margin-top:12px">
      <dt>${t("Activities")}</dt><dd>${f.num(g.activities)} ${g.first ? `<span class="muted">(${f.dateShort(g.first)} ${g.first.slice(0, 4)} → ${f.dateShort(g.last)})</span>` : ""}</dd>
      <dt>${t("FIT files processed")}</dt><dd>${f.num(g.with_fit)} / ${f.num(g.activities)}</dd>
      <dt>${t("Nights")}</dt><dd>${f.num(g.nights)} ${g.nights_first ? `<span class="muted">${t("(since {date})", { date: `${f.dateShort(g.nights_first)} ${g.nights_first.slice(0, 4)}` })}</span>` : ""}</dd>
      <dt>${t("Last sync")}</dt><dd>${s.last_sync ? f.esc(s.last_sync.replace("T", " ")) : "–"}</dd>
    </dl>`;
}

function garminCard(st) {
  const g = st.garmin;
  const garminLink = `<a href="${GARMIN_KEY_URL}" target="_blank" rel="noopener noreferrer">Garmin Connect</a>`;
  if (g.connected) {
    return card({
      title: "Garmin Connect", sub: t("Official Personal API · main source"),
      actions: `<button class="btn" data-act="garmin-sync" ${st.demo ? "disabled" : ""}>${t("Sync")}</button><button class="btn" data-act="garmin-forget">${t("Delete key")}</button>`,
      body: `<div id="garmin-live">${garminLive(g)}</div>
        <p class="muted small">${t("To revoke access, also delete the key on {link}.", { link: garminLink })}</p>`,
    });
  }
  const keyLink = `<a href="${GARMIN_KEY_URL}" target="_blank" rel="noopener noreferrer"><b>Garmin Connect → Personal API Key</b></a>`;
  return card({
    title: "Garmin Connect", sub: t("Official Personal API · your password is never used here"),
    body: `
      <ol class="steps">
        <li>${t("Open {link} (signed in to your account).", { link: keyLink })}</li>
        <li>${t("Click <b>Create Key</b>, read the terms and pick an expiry (<b>90 or 180 days</b> recommended).")}</li>
        <li>${t("Copy the key (it's shown only once) and paste it below.")}</li>
      </ol>
      <form class="key-form" id="garmin-form" autocomplete="off">
        <input class="input" type="password" name="key" placeholder="${f.esc(t("Paste your Garmin Personal API key"))}" autocomplete="off" spellcheck="false" ${st.demo ? "disabled" : ""} required>
        <button class="btn primary" type="submit" ${st.demo ? "disabled" : ""}>${t("Connect")}</button>
      </form>
      <div class="form-msg" id="garmin-msg"></div>
      <p class="muted small">${t("The key is checked with Garmin, then stored in <code>data/secrets/</code> (access restricted to your Windows account). The access token (24 h) stays in memory. The only requests go to <code>personal.connectapi.garmin.com</code>.")}</p>`,
  });
}

// ---------------------------------------------------------------- Strava
function stravaCard(st) {
  const s = st.strava;
  const policy = `<p class="muted small">${t("Strava API policy 2026: data obtained through the API may not be kept for more than 7 days or indexed. TrainLab therefore keeps it in a separate cache, purged automatically, shown only on recent sessions (names, descriptions, shoes) and never used in calculations or in the Lab.")}</p>`;
  if (!s.configured) {
    const appLink = `<a href="https://www.strava.com/settings/api" target="_blank" rel="noopener noreferrer"><b>strava.com/settings/api</b></a>`;
    return card({
      title: "Strava", sub: t("Optional · enriches the last 7 days"),
      body: `
        <ol class="steps">
          <li>${t("Create an application on {link} (Strava subscription required).", { link: appLink })}</li>
          <li>${t("<b>Authorization Callback Domain</b>: <code>127.0.0.1</code>")}</li>
          <li>${t("Copy the <b>Client ID</b> and the <b>Client Secret</b> into the <code>.env</code> file at the root of the folder (never into a chat).")}</li>
          <li>${t("Reload this page, then click “Connect Strava”.")}</li>
        </ol>${policy}`,
    });
  }
  if (!s.connected) {
    return card({
      title: "Strava", sub: t("App configured"),
      body: `<p>${t("Allow TrainLab to read your activities (read-only).")}</p>
        <a class="btn strava" href="/api/strava/connect">${t("Connect Strava")}</a>
        <p class="muted small">${t("Expected redirect: {uri}", { uri: `<code>${f.esc(s.redirect_uri)}</code>` })}</p>${policy}`,
    });
  }
  const who = s.athlete ? `${f.esc(s.athlete.firstname || "")} ${f.esc(s.athlete.lastname || "")}` : "";
  return card({
    title: "Strava", sub: who ? t("Connected · {who}", { who }) : t("Connected"),
    actions: `<button class="btn" data-act="strava-sync">${t("Refresh")}</button><button class="btn" data-act="strava-off">${t("Disconnect")}</button>`,
    body: `<div class="sync-live">${status(s.sync.phase === "error" ? "critical" : "good", t(s.sync.message || "Connected"))}</div>
      <dl class="kv" style="margin-top:12px">
        <dt>${t("Cached sessions (≤ 7 d)")}</dt><dd>${f.num(s.cached)}</dd>
        <dt>${t("15-min read quota")}</dt><dd>${f.num(s.rate.used_15)} / ${f.num(s.rate.limit_15)}</dd>
        <dt>${t("Daily read quota")}</dt><dd>${f.num(s.rate.used_day)} / ${f.num(s.rate.limit_day)}</dd>
      </dl>${policy}`,
  });
}

// ---------------------------------------------------------------- physiology
function physioCard(s) {
  const z = s.hr_zones || [];
  const gz = s.garmin_zones;
  return card({
    title: t("Physiological settings"), sub: t("Used by the load model (TRIMP → hrTSS)"),
    body: `
      <form id="physio-form" class="form-grid">
        <label class="toggle span-all"><input type="checkbox" name="auto_hr" ${s.auto_hr ? "checked" : ""}> ${t("Update automatically from Garmin (zones, max HR, threshold, resting HR)")}</label>
        <label class="field">${t("Max HR")}<input class="input" name="hr_max" type="number" min="150" max="230" value="${s.hr_max}"></label>
        <label class="field">${t("Resting HR")}<input class="input" name="hr_rest" type="number" min="30" max="90" value="${s.hr_rest}"></label>
        <label class="field">${t("Threshold HR (LTHR)")}<input class="input" name="lthr" type="number" min="120" max="210" value="${s.lthr}"></label>
        <label class="field">${t("Weight (kg)")}<input class="input" name="weight" type="number" step="0.1" value="${s.weight}"></label>
        <div class="span-all zones-edit">
          <div class="muted small">${t("Lower bounds of zones Z2 → Z5 (bpm)")}</div>
          <div class="zone-inputs">${[0, 1, 2, 3].map((i) => `<label class="field">Z${i + 2}<input class="input" name="z${i}" type="number" value="${z[i] ?? ""}"></label>`).join("")}</div>
        </div>
        <label class="field">${t("Fitness CTL (days)")}<input class="input" name="ctl_days" type="number" min="14" max="90" value="${s.ctl_days}"></label>
        <label class="field">${t("Fatigue ATL (days)")}<input class="input" name="atl_days" type="number" min="3" max="21" value="${s.atl_days}"></label>
        <div class="span-all form-actions"><button class="btn primary" type="submit">${t("Save & recalculate")}</button><span class="form-msg" id="physio-msg"></span></div>
      </form>
      ${gz ? `<p class="muted small">${t("Garmin zones ({method}): max HR {max}, threshold {lthr}, resting {rest}.", { method: f.esc(gz.trainingMethod || ""), max: f.num(gz.maxHeartRateUsed), lthr: f.num(gz.lactateThresholdHeartRateUsed), rest: f.num(gz.restingHeartRateUsed) })}</p>` : ""}`,
  });
}

// ---------------------------------------------------------------- goals
function goalsCard(goals) {
  const row = (g) => `
    <tr data-id="${g.id}">
      <td><input class="input" name="name" value="${f.esc(g.name)}"></td>
      <td><input class="input" name="date" type="date" value="${f.esc(g.date)}"></td>
      <td><select class="input" name="sport">${SPORT_OPTS.map(([v, l]) => `<option value="${v}" ${g.sport === v ? "selected" : ""}>${l}</option>`).join("")}</select></td>
      <td><input class="input num" name="distance" type="number" step="0.001" value="${g.distance ? g.distance / 1000 : ""}" placeholder="km"></td>
      <td><input class="input num" name="target_time" value="${g.target_time ? f.duration(g.target_time, { hms: g.target_time >= 3600 }) : ""}" placeholder="h:mm:ss"></td>
      <td><select class="input" name="priority">${["A", "B", "C"].map((p) => `<option ${g.priority === p ? "selected" : ""}>${p}</option>`).join("")}</select></td>
      <td class="r"><button class="btn icon" type="button" data-act="goal-del" title="${f.esc(t("Delete"))}">✕</button></td>
    </tr>`;
  return card({
    title: t("Goals"), sub: t("Countdown and predictions on the Cockpit"),
    actions: `<button class="btn" data-act="goal-add">${t("Add")}</button><button class="btn primary" data-act="goal-save">${t("Save")}</button>`,
    body: `<div class="table-wrap"><table class="data goals-table" id="goals"><thead><tr><th>${t("Name")}</th><th>${t("Date")}</th><th>${t("Type")}</th><th>${t("Distance")}</th><th>${t("Target")}</th><th>${t("Prio.")}</th><th></th></tr></thead>
      <tbody>${goals.map(row).join("")}</tbody></table></div><span class="form-msg" id="goals-msg"></span>`,
  });
}

function parseHms(s) {
  if (!s) return null;
  const p = s.trim().split(":").map(Number);
  if (p.some((x) => !Number.isFinite(x))) return null;
  return p.reduce((acc, x) => acc * 60 + x, 0);
}

// ---------------------------------------------------------------- privacy
function privacyCard() {
  return card({
    title: t("Data & privacy"),
    body: `<div class="privacy">
      <div><h3>${t("Where your data lives")}</h3><p>${t("Everything stays on this PC: the <code>data/sport.db</code> database (SQLite), the original Garmin files in <code>data/fit/</code>, secrets in <code>data/secrets/</code>. The server only listens on <code>127.0.0.1</code>.")}</p></div>
      <div><h3>${t("What leaves this PC")}</h3><p>${t("Only the calls to <code>personal.connectapi.garmin.com</code> and (if enabled) <code>www.strava.com</code>. Maps load OpenStreetMap tiles: only the coordinates of the tiles shown are requested, never your track.")}</p></div>
      <div><h3>${t("Analysis in Jupyter")}</h3><pre class="code">import sqlite3, pandas as pd
con = sqlite3.connect(r"data/sport.db")
acts = pd.read_sql("select * from activities", con)
well = pd.read_sql("select * from daily_wellness", con)</pre></div>
    </div>`,
  });
}

// ---------------------------------------------------------------- events
function bind(view, redraw) {
  const msg = (id, text, ok = true) => { const m = view.querySelector(id); if (m) { m.textContent = text; m.className = `form-msg ${ok ? "ok" : "err"}`; } };

  view.querySelector("#garmin-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = e.target.key;
    const btn = e.target.querySelector("button");
    btn.disabled = true;
    msg("#garmin-msg", t("Checking with Garmin…"));
    try {
      await api.post("/api/garmin/key", { key: input.value });
      input.value = "";
      await redraw();
    } catch (err) {
      msg("#garmin-msg", err.message.replace(/^\d+ /, ""), false);
      btn.disabled = false;
    }
  });

  view.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const act = b.dataset.act;
    if (act === "garmin-sync") { await api.post("/api/garmin/sync"); b.textContent = t("Sync started…"); }
    if (act === "garmin-forget" && confirm(t("Delete the Garmin key from this PC? (remember to delete it on Garmin Connect too)"))) { await api.del("/api/garmin/key"); await redraw(); }
    if (act === "strava-sync") { await api.post("/api/strava/sync"); b.textContent = t("Refresh started…"); }
    if (act === "strava-off" && confirm(t("Disconnect Strava and clear the cache?"))) { await api.post("/api/strava/disconnect"); await redraw(); }
    if (act === "goal-add") {
      const tb = view.querySelector("#goals tbody");
      tb.appendChild(el(`<table><tbody><tr data-id="new"><td><input class="input" name="name" placeholder="${f.esc(t("New goal"))}"></td><td><input class="input" name="date" type="date"></td>
        <td><select class="input" name="sport">${SPORT_OPTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></td>
        <td><input class="input num" name="distance" type="number" step="0.001" placeholder="km"></td><td><input class="input num" name="target_time" placeholder="h:mm:ss"></td>
        <td><select class="input" name="priority"><option>A</option><option selected>B</option><option>C</option></select></td><td class="r"><button class="btn icon" type="button" data-act="goal-del">✕</button></td></tr></tbody></table>`).querySelector("tr"));
    }
    if (act === "goal-del") {
      const tr = b.closest("tr");
      if (tr.dataset.id !== "new" && confirm(t("Delete this goal?"))) await api.del(`/api/goals/${tr.dataset.id}`);
      tr.remove();
    }
    if (act === "goal-save") {
      try {
        for (const tr of view.querySelectorAll("#goals tbody tr")) {
          const v = (n) => tr.querySelector(`[name="${n}"]`).value;
          if (!v("name") || !v("date")) continue;
          const body = { name: v("name"), date: v("date"), sport: v("sport"), distance: v("distance") ? Math.round(Number(v("distance")) * 1000) : null,
                         target_time: parseHms(v("target_time")), priority: v("priority"), notes: null };
          if (tr.dataset.id === "new") await api.post("/api/goals", body);
          else await api.put(`/api/goals/${tr.dataset.id}`, body);
        }
        await redraw();
        msg("#goals-msg", t("Goals saved"));
      } catch (err) { msg("#goals-msg", err.message, false); }
    }
  });

  view.querySelector("#physio-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const n = (k) => Number(fd.get(k));
    const body = { auto_hr: fd.get("auto_hr") === "on", hr_max: n("hr_max"), hr_rest: n("hr_rest"), lthr: n("lthr"), weight: n("weight"),
                   hr_zones: [0, 1, 2, 3].map((i) => n(`z${i}`)), ctl_days: n("ctl_days"), atl_days: n("atl_days") };
    if (body.hr_zones.some((x, i) => i && x <= body.hr_zones[i - 1])) { msg("#physio-msg", t("Zones must be in increasing order"), false); return; }
    msg("#physio-msg", t("Recalculating…"));
    try { await api.put("/api/settings", body); msg("#physio-msg", t("Saved — loads recalculated")); }
    catch (err) { msg("#physio-msg", err.message, false); }
  });
}
