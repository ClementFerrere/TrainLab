// Hash router + shell (sync status, page titles).
import { api } from "./api.js";
import { disposeCharts, hideTip, seg, onSeg } from "./ui.js";
import { esc, clock } from "./fmt.js";
import { lang, t } from "./i18n.js";

const ROUTES = {
  "": { key: "cockpit", title: t("Cockpit"), sub: t("Your form, load and recovery at a glance"), load: () => import("./pages/cockpit.js") },
  journal: { key: "journal", title: t("Training log"), sub: t("All your sessions, week after week"), load: () => import("./pages/journal.js") },
  activity: { key: "journal", title: t("Session"), sub: "", load: () => import("./pages/activity.js") },
  profile: { key: "profile", title: t("Athlete profile"), sub: t("Your runner profile, your predictions and what backs them"), load: () => import("./pages/profile.js") },
  load: { key: "load", title: t("Load & goals"), sub: t("Fitness, fatigue, predictions and progress"), load: () => import("./pages/load.js") },
  sleep: { key: "sleep", title: t("Sleep & recovery"), sub: t("Nights, HRV, resting HR, Body Battery"), load: () => import("./pages/sleep.js") },
  ml: { key: "ml", title: t("ML predictions"), sub: t("What your data can predict — honestly evaluated on a period the models never saw"), load: () => import("./pages/ml.js") },
  lab: { key: "lab", title: t("Lab"), sub: t("Explore the correlations between training, sleep and performance"), load: () => import("./pages/lab.js") },
  settings: { key: "settings", title: t("Settings & sources"), sub: t("Garmin / Strava connections, physiological settings, goals"), load: () => import("./pages/settings.js") },
};

const view = document.getElementById("view");
let cleanup = null;
let renderToken = 0;

function parseHash() {
  const raw = location.hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  const parts = path.split("/").filter(Boolean);
  return { name: parts[0] || "", args: parts.slice(1), query: Object.fromEntries(new URLSearchParams(query)) };
}

async function route() {
  const { name, args, query } = parseHash();
  const r = ROUTES[name] || ROUTES[""];
  const token = ++renderToken;
  document.querySelectorAll(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === r.key));
  document.getElementById("page-title").textContent = r.title;
  document.getElementById("page-sub").textContent = r.sub;
  document.getElementById("topbar-right").innerHTML = "";
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  hideTip();
  if (lastFp) renderedFp = lastFp;  // this render shows the latest synced data
  document.getElementById("data-toast")?.remove();
  view.classList.add("loading");
  try {
    const mod = await r.load();
    if (token !== renderToken) return;
    disposeCharts();
    view.innerHTML = "";
    window.scrollTo(0, 0);
    cleanup = (await mod.render(view, { args, query, setTitle, setActions })) || null;
  } catch (e) {
    console.error(e);
    view.innerHTML = `<div class="card"><div class="empty"><h3>${t("Oops, this page crashed")}</h3><p class="muted">${esc(e.message)}</p></div></div>`;
  } finally {
    if (token === renderToken) view.classList.remove("loading");
  }
}

function setTitle(title, sub = "") {
  document.getElementById("page-title").textContent = title;
  document.getElementById("page-sub").textContent = sub;
}
function setActions(html) {
  document.getElementById("topbar-right").innerHTML = html;
  return document.getElementById("topbar-right");
}

// ---------------------------------------------------------------- sync status
function dotClass(s) {
  if (!s) return "";
  if (s.running) return "busy";
  if (s.phase === "error") return "err";
  if (s.phase === "paused") return "warn";
  if (s.phase === "ok") return "ok";
  return "";
}

// Data fingerprint at the time the current page was rendered: when a sync cycle
// finishes with different data, offer a refresh instead of silently showing stale charts.
let renderedFp = null;
let lastFp = null;
const fingerprint = (g) => `${g.activities}|${g.with_fit}|${g.nights}|${g.last}|${g.nights_last}`;

function showDemoBanner() {
  if (document.getElementById("demo-banner")) return;
  const b = document.createElement("div");
  b.id = "demo-banner";
  b.className = "demo-banner";
  b.innerHTML = t("<b>DEMO DATA</b> — synthetic sessions and nights, not yours. Your real data: {link}", { link: '<a href="http://127.0.0.1:8765">127.0.0.1:8765</a>' });
  document.querySelector(".main").prepend(b);
}

function newDataToast() {
  if (document.getElementById("data-toast")) return;
  const toast = document.createElement("div");
  toast.id = "data-toast";
  toast.className = "toast";
  toast.innerHTML = `<span>${t("New Garmin data synced")}</span><button class="btn primary" type="button">${t("Refresh")}</button><button class="btn" type="button" aria-label="${t("Close")}">✕</button>`;
  const [refresh, close] = toast.querySelectorAll("button");
  refresh.onclick = () => { toast.remove(); api.clearCache(); route(); };
  close.onclick = () => { toast.remove(); renderedFp = lastFp; };
  document.body.appendChild(toast);
}

async function refreshStatus() {
  try {
    const st = await api.get("/api/status");
    const g = st.garmin, s = st.strava;
    const box = document.getElementById("sync-box");
    if (st.demo) {
      showDemoBanner();
      box.innerHTML = `<div class="sync-row"><span class="dot warn"></span><span class="label"><b>${t("Demo mode")}</b><br><span class="muted">${t("synthetic data")}</span></span></div>`;
      return;
    }
    lastFp = fingerprint(g);
    if (renderedFp === null) renderedFp = lastFp;
    if (!g.sync.running && lastFp !== renderedFp) newDataToast();
    const gs = g.sync;
    const when = gs.last_sync ? clock(gs.last_sync.slice(11, 16)) : "";
    const gLine = !g.connected ? t("Not connected")
      : gs.running ? esc(t(gs.message || "Syncing…", gs.args))
      : gs.phase === "ok" ? `${t("Up to date")}${when ? ` · ${when}` : ""} · ${t("{n} sessions", { n: g.activities })}`
      : gs.phase === "paused" ? t("Paused, resuming at {time}", { time: esc(clock((gs.waiting_until || "").slice(11, 16))) })
      : gs.phase === "error" ? t("Error — see Settings")
      : esc(t(gs.message || "Connected", gs.args));
    const sLine = s.connected ? esc(t(s.sync.message || "Connected (7 d)")) : t("Optional");
    box.innerHTML = `
      <div class="sync-row"><span class="dot ${g.connected ? dotClass(g.sync) : ""}"></span><span class="label"><b>Garmin</b><br><span class="muted">${gLine}</span></span></div>
      <div class="sync-row"><span class="dot ${s.connected ? dotClass(s.sync) : ""}"></span><span class="label"><b>Strava</b><br><span class="muted">${sLine}</span></span></div>`;
  } catch { /* server restarting */ }
}

// ---------------------------------------------------------------- language switch
// One click: the choice is saved server-side (same language in every browser), then the
// page reloads so every label, number and date is rendered again in that language.
function mountLangSwitch() {
  const box = document.getElementById("lang-switch");
  box.innerHTML = seg("lang", [["en", "EN"], ["fr", "FR"]], lang);
  box.querySelector(".seg").setAttribute("aria-label", t("Language"));
  onSeg(box, "lang", async (l) => {
    if (l === lang) return;
    await api.put("/api/settings", { lang: l });
    // drops a ?lang= override; without a query the URL would not change (only its #route),
    // which the browser treats as an in-page jump, not a reload
    if (location.search) location.replace(location.pathname + location.hash);
    else location.reload();
  });
}

document.title = t("TrainLab — your training lab");
document.querySelectorAll("[data-i18n]").forEach((n) => { n.textContent = t(n.textContent.trim()); });
mountLangSwitch();
addEventListener("hashchange", route);
route();
refreshStatus();
setInterval(refreshStatus, 5000);
