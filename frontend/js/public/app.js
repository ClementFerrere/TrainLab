// Public edition: hash router + shell. Five pages plus "Your data", no settings, no sync:
// what a visitor of the public site sees. The training log and session pages are the
// full app's. On the public site the data is either the sample athlete's or the
// visitor's own, analysed in the browser (see site.js).
import { api } from "../api.js";
import { disposeCharts, hideTip, seg, onSeg } from "../ui.js";
import { esc } from "../fmt.js";
import { lang, t } from "../i18n.js";
import { SITE, source, engine, connect } from "./site.js";
import { countPage, countEvent } from "./stats.js";

const ROUTES = {
  "": { key: "today", title: t("Today"), sub: t("How ready you are, and why"), load: () => import("./today.js") },
  journal: { key: "journal", title: t("Training log"), sub: t("All your sessions, week after week"), load: () => import("../pages/journal.js") },
  activity: { key: "journal", title: t("Session"), sub: "", load: () => import("../pages/activity.js") },
  profile: { key: "profile", title: t("Athlete profile"), sub: t("What kind of runner you are, and what you could run today"), load: () => import("./profile.js") },
  load: { key: "load", title: t("Load & progress"), sub: t("Are you getting fitter, and at what risk?"), load: () => import("./load.js") },
  sleep: { key: "sleep", title: t("Sleep & recovery"), sub: t("Your nights, and what training does to them"), load: () => import("./sleep.js") },
  yours: { key: "yours", title: t("Your data"), sub: t("The same analysis on your own training, in two ways"), load: () => import("./yours.js") },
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
  countPage(name);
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
    if (!e.friendly) console.error(e);
    view.innerHTML = `<div class="card"><div class="empty"><h3>${e.friendly ? esc(e.title) : t("Oops, this page crashed")}</h3><p class="muted">${esc(e.message)}</p>
      ${e.friendly ? `<a class="btn" href="#/journal">${t("Back to the training log")}</a>` : ""}</div></div>`;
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

// Who is on screen. Public site: the sample athlete, or the visitor's own data.
// Local preview: the sample athlete (demo server) or the owner's data (never published).
async function banner() {
  let kind = SITE ? (source() === "mine" ? "mine" : "sample") : "preview";
  if (!SITE) {
    try { if ((await api.get("/api/status")).demo) kind = "demo"; } catch { /* server restarting */ }
  }
  const text = {
    sample: `${t("You are looking at <b>a sample athlete</b> · simulated data")} <a class="pub-cta" href="#/yours" data-count="cta-try-your-data" data-count-title="Banner: Try it with your data">${t("Try it with your data")} →</a>`,
    mine: `${t("<b>Your data</b> · analysed in this browser, never uploaded")} <a href="#/yours">${t("Manage")}</a>`,
    demo: t("<b>Sample athlete</b> · simulated data, for illustration — this is what a visitor of the public site sees"),
    preview: t("<b>Preview of the public edition</b> on your own data · only visible on this computer"),
  }[kind];
  let b = document.querySelector(".pub-banner");
  if (!b) { b = document.createElement("div"); document.querySelector(".pub-main").prepend(b); }
  b.className = `pub-banner ${kind === "mine" || kind === "preview" ? "" : "demo"}`;
  b.innerHTML = text;
  document.getElementById("pub-foot").innerHTML = `<span>TrainLab</span><span class="muted">${{
    sample: t("Sample athlete: simulated sessions and nights. Models and sources are described under each chart."),
    demo: t("Sample athlete: simulated sessions and nights. Models and sources are described under each chart."),
    mine: t("Your files were analysed in this browser: nothing from them was sent anywhere."),
    preview: t("Public edition, local preview. Your full app stays at {link}.", { link: `<a href="/">${esc(location.host)}</a>` }),
  }[kind]}</span>${SITE ? `<span class="muted">${t("Visits are counted anonymously, without cookies.")}</span>` : ""}<span class="pub-social"><a href="https://www.instagram.com/trainlab_app/" target="_blank" rel="noopener" data-count="out-instagram">Instagram</a><a href="https://www.tiktok.com/@trainlab_app" target="_blank" rel="noopener" data-count="out-tiktok">TikTok</a></span>`;
}

function mountLangSwitch() {
  const box = document.getElementById("lang-switch");
  box.innerHTML = seg("lang", [["en", "EN"], ["fr", "FR"]], lang);
  box.querySelector(".seg").setAttribute("aria-label", t("Language"));
  onSeg(box, "lang", async (l) => {
    if (l === lang) return;
    countEvent(`lang-${l}`, `Language: ${l.toUpperCase()}`);
    if (SITE) localStorage.setItem("trainlab.lang", l);  // static site: read back by index.html
    else await api.put("/api/settings", { lang: l });
    // same URL but for the #route would only be an in-page jump: reload for real
    if (location.search) location.replace(location.pathname + location.hash);
    else location.reload();
  });
}

// The visitor's own data: start the in-browser engine before the first page asks for it.
async function openMine() {
  view.innerHTML = `<div class="card"><div class="empty"><h3>${t("Opening your data…")}</h3><p class="muted" id="pub-boot">${t("Loading the analysis engine")}</p></div></div>`;
  try {
    const s = await engine.start();
    if (!s.activities) { connect("demo"); location.hash = "#/yours"; }
  } catch (e) {
    console.error(e);
    connect("demo");
  }
}

document.title = t("TrainLab — your training, explained");
document.querySelectorAll("[data-i18n]").forEach((n) => { n.textContent = t(n.textContent.trim()); });
mountLangSwitch();
connect();
addEventListener("trainlab:source", banner);
addEventListener("hashchange", route);
(SITE && source() === "mine" ? openMine() : Promise.resolve()).then(() => { banner(); route(); });
