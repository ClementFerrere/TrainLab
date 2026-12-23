// Public edition: hash router + shell. Five pages, no settings, no sync: what a visitor
// of the public site will see. The training log and session pages are the full app's.
import { api } from "../api.js";
import { disposeCharts, hideTip, seg, onSeg } from "../ui.js";
import { esc } from "../fmt.js";
import { lang, t } from "../i18n.js";

const ROUTES = {
  "": { key: "today", title: t("Today"), sub: t("How ready you are, and why"), load: () => import("./today.js") },
  journal: { key: "journal", title: t("Training log"), sub: t("All your sessions, week after week"), load: () => import("../pages/journal.js") },
  activity: { key: "journal", title: t("Session"), sub: "", load: () => import("../pages/activity.js") },
  profile: { key: "profile", title: t("Athlete profile"), sub: t("What kind of runner you are, and what you could run today"), load: () => import("./profile.js") },
  load: { key: "load", title: t("Load & progress"), sub: t("Are you getting fitter, and at what risk?"), load: () => import("./load.js") },
  sleep: { key: "sleep", title: t("Sleep & recovery"), sub: t("Your nights, and what training does to them"), load: () => import("./sleep.js") },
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
  document.querySelectorAll(".pub-nav a").forEach((a) => a.classList.toggle("active", a.dataset.route === r.key));
  setTitle(r.title, r.sub);
  document.getElementById("topbar-right").innerHTML = "";
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  hideTip();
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

// Who is on screen: the sample athlete (demo data, what the site will show) or the
// owner's own data (local preview, never published).
async function banner() {
  let demo = false;
  try { demo = (await api.get("/api/status")).demo; } catch { /* server restarting */ }
  const b = document.createElement("div");
  b.className = `pub-banner ${demo ? "demo" : ""}`;
  b.innerHTML = demo
    ? t("<b>Sample athlete</b> · simulated data, for illustration — this is what a visitor of the public site sees")
    : t("<b>Preview of the public edition</b> on your own data · only visible on this computer");
  document.querySelector(".pub-main").prepend(b);
  document.getElementById("pub-foot").innerHTML = `<span>TrainLab</span><span class="muted">${demo
    ? t("Sample athlete: simulated sessions and nights. Models and sources are described under each chart.")
    : t("Public edition, local preview. Your full app stays at {link}.", { link: `<a href="/">${esc(location.host)}</a>` })}</span>`;
}

function mountLangSwitch() {
  const box = document.getElementById("lang-switch");
  box.innerHTML = seg("lang", [["en", "EN"], ["fr", "FR"]], lang);
  box.querySelector(".seg").setAttribute("aria-label", t("Language"));
  onSeg(box, "lang", async (l) => {
    if (l === lang) return;
    await api.put("/api/settings", { lang: l });
    location.replace(location.pathname + location.hash);
  });
}

document.title = t("TrainLab — your training, explained");
document.querySelectorAll("[data-i18n]").forEach((n) => { n.textContent = t(n.textContent.trim()); });
mountLangSwitch();
banner();
addEventListener("hashchange", route);
route();
