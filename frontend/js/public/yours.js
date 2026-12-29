// Public edition — "Your data": how to get the same analysis on your own training, the
// two ways in (FIT files, or the full Garmin export) and the import itself. Files are
// analysed in this browser by TrainLab's own code (js/public/mine_worker.js).
import { t, tn } from "../i18n.js";
import { card } from "../ui.js";
import * as f from "../fmt.js";
import { SITE, source, engine, connect } from "./site.js";
import { countEvent } from "./stats.js";

const EXPORT_URL = "https://www.garmin.com/account/datamanagement/exportdata/";
const ICON = {
  yes: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4 4L19 7"/></svg>',
  no: '<svg viewBox="0 0 24 24"><path d="M7 7l10 10M17 7L7 17"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  drop: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5"/><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/></svg>',
};

const gets = (items) => `<ul class="py-gets">${items.map(([ok, text]) => `<li class="${ok ? "yes" : "no"}">${ok ? ICON.yes : ICON.no}<span>${text}</span></li>`).join("")}</ul>`;
const steps = (items) => `<ol class="py-steps">${items.map((s) => `<li>${s}</li>`).join("")}</ol>`;
// Most visitors arrive from a reel, on a phone. The full Garmin export (sleep, HRV, readiness) is
// a zip of up to several GB: the phone path asks for it right away and sends the page to a computer.
const isPhone = () => matchMedia("(pointer: coarse) and (max-width: 900px)").matches;
const pageLink = () => `${location.origin}${location.pathname}#/yours`;

export async function render(view) {
  const mine = source() === "mine";
  const phone = isPhone();
  const drop = `<div class="span-12" id="py-import">${dropCard(mine, phone)}</div>`;
  // on a phone: the phone path first, then the file picker, then the details of both options
  view.innerHTML = `
    <div class="grid">
      <div class="span-12">${intro(mine)}</div>
      ${phone && !mine ? `<div class="span-12">${phoneCard()}</div>` : ""}
      ${phone ? drop : ""}
      <div class="span-6">${optionFit()}</div>
      <div class="span-6">${optionExport()}</div>
      ${phone ? "" : drop}
      <div class="span-12">${privacy()}</div>
    </div>`;

  view.querySelector("#py-sendlink")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    countEvent("phone-send-link", "Phone: send myself the link");
    if (navigator.share) {
      try { await navigator.share({ title: "TrainLab", text: t("TrainLab: my training, analysed on my computer"), url: pageLink() }); } catch { /* closed */ }
      return;
    }
    try {
      await navigator.clipboard.writeText(pageLink());
      btn.textContent = t("Link copied");
    } catch {
      location.href = view.querySelector(".py-mail").href;
    }
  });

  view.querySelector("#py-demo")?.addEventListener("click", () => { countEvent("back-to-sample", "Back to the sample athlete"); connect("demo"); location.hash = "#/"; });
  view.querySelector("#py-delete")?.addEventListener("click", async (e) => {
    if (!confirm(t("Delete your data from this browser? The sample athlete comes back."))) return;
    e.target.disabled = true;
    countEvent("delete-my-data", "Delete my data");
    await engine.reset();
    connect("demo");
    location.hash = "#/";
  });
  if (mine) showSummary(view);
  const input = view.querySelector("#py-files");
  const zone = view.querySelector(".py-drop");
  if (!input || !zone) return;
  input.addEventListener("change", () => input.files.length && run(view, input.files));
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    const files = [...e.dataTransfer.files].filter((x) => /\.(fit|zip)$/i.test(x.name));
    if (files.length) run(view, files);
  });
}

function intro(mine) {
  return card({
    cls: "glow py-intro",
    body: `
      <div class="eyebrow">${t("Your data")}</div>
      <div class="py-title">${mine ? t("Your training, analysed") : t("Get the same analysis on your own training")}</div>
      <p class="pt-text">${mine
        ? t("Every page now shows your own sessions. Add more files below at any time, or go back to the sample athlete.")
        : t("Everything else on this site shows a sample athlete with simulated data. Bring your own files and every page (readiness, injury risk, profile, sleep) is rebuilt from your training, right here in your browser.")}</p>
      ${mine ? `<div class="py-mine"><span id="py-summary" class="muted"></span>
        <div class="py-actions"><button class="btn" id="py-demo">${t("See the sample athlete")}</button>
        <button class="btn danger" id="py-delete">${t("Delete my data")}</button></div></div>` : ""}`,
  });
}

function optionFit() {
  return card({
    cls: "py-option",
    body: `
      <div class="py-badge">${t("Quickest")}</div>
      <h2>${t("Option 1 · Session files (FIT)")}</h2>
      <div class="sub">${t("A few minutes · any watch or bike computer")}</div>
      ${steps([
        t("On {site}, open a session, click the gear icon, then <b>Export Original</b>: you get a .zip, no need to open it.", { site: '<a href="https://connect.garmin.com" target="_blank" rel="noopener" data-count="out-garmin-connect" data-count-title="Link: Garmin Connect (FIT files)">connect.garmin.com</a>' }),
        t("Other brands (Coros, Suunto, Wahoo, Polar…): use the app's “export FIT file” option."),
        t("Drop several files at once: six weeks of sessions or more make fitness and injury risk meaningful."),
      ])}
      ${gets([[true, t("Training log and session analysis")], [true, t("Athlete profile and race predictions")],
        [true, t("Fitness, fatigue and injury risk")], [false, t("Sleep, HRV and the morning readiness (not in session files)")]])}`,
  });
}

function optionExport() {
  return card({
    cls: "py-option",
    body: `
      <div class="py-badge full">${t("Complete")}</div>
      <h2>${t("Option 2 · Your full Garmin export")}</h2>
      <div class="sub">${t("Garmin sends it by email, usually within 48 hours")}</div>
      ${steps([
        t("Sign in to your Garmin account and open {link}, then <b>Request Data Export</b>.", { link: `<a href="${EXPORT_URL}" target="_blank" rel="noopener" data-count="out-garmin-export" data-count-title="Link: Garmin data export">${t("Data Management → Export Your Data")}</a>` }),
        t("Garmin emails you a download link, usually within 48 hours (sometimes longer)."),
        t("Drop the downloaded .zip here as it is: no need to unzip it, even if it weighs several GB."),
      ])}
      ${gets([[true, t("Everything in option 1, over your whole history")], [true, t("Sleep, HRV and resting heart rate")],
        [true, t("The full morning readiness: body × legs")]])}
      <p class="pf-note">${t("Sessions of the last two years are analysed in detail; older ones keep their summary.")}</p>`,
  });
}

function phoneCard() {
  const mail = `mailto:?subject=${encodeURIComponent(t("TrainLab: try it on my computer"))}&body=${encodeURIComponent(pageLink())}`;
  return card({
    cls: "glow py-phone",
    body: `
      <div class="py-badge full">${t("On a phone")}</div>
      <h2>${t("Start here, finish on a computer")}</h2>
      <div class="sub">${t("Two minutes now, a few minutes at a computer when Garmin's email arrives")}</div>
      <ol class="py-steps">
        <li>${t("<b>Request your Garmin export now</b>: one button on Garmin's site, and their email comes within 48 hours.")}
          <a class="btn primary py-pbtn" href="${EXPORT_URL}" target="_blank" rel="noopener" data-count="out-garmin-export" data-count-title="Link: Garmin data export">${t("Request my Garmin export")}</a></li>
        <li>${t("<b>Send yourself this page</b>, to find it again on your computer.")}
          <button class="btn py-pbtn" id="py-sendlink">${t("Send me the link")}</button>
          <a class="py-mail" href="${mail}" data-count="phone-email-link" data-count-title="Phone: email myself the link">${t("or email it to myself")}</a></li>
        <li>${t("<b>On the computer</b>, open the link and drop the .zip from Garmin's email: every page is rebuilt from your training.")}</li>
      </ol>
      <p class="pf-note">${t("Already have .fit or .zip files on this phone? Choose them just below: the import works here too.")}</p>`,
  });
}

function dropCard(mine, phone = false) {
  if (!SITE) {
    return card({ body: `<div class="py-drop off">${ICON.drop}<b>${t("Import works on the public site")}</b>
      <span class="muted">${t("This local preview shows your own data already.")}</span></div>` });
  }
  return card({
    body: `
      <label class="py-drop">
        <input type="file" id="py-files" multiple accept=".fit,.zip">
        ${ICON.drop}
        <b>${mine ? t("Add more .fit or .zip files") : phone ? t("Choose your .fit or .zip files") : t("Drop your .fit or .zip files here")}</b>
        <span class="muted">${phone ? t("from this phone's files · several at once is fine") : t("or click to choose them · several at once is fine")}</span>
      </label>
      <div class="py-progress" id="py-progress" hidden></div>`,
  });
}

function privacy() {
  return `<div class="py-privacy">${ICON.lock}<p>${t("<b>Private by design.</b> No account, no upload, no server: your files are read and analysed by this browser tab. The result stays in this browser's storage so you can come back; “Delete my data” removes it. The first import downloads the analysis engine (about 20 MB), once.")} ${t("The site only counts visits, anonymously and without cookies (GoatCounter): pages seen and buttons used, never anything from your files.")}</p></div>`;
}

async function showSummary(view) {
  const box = view.querySelector("#py-summary");
  try {
    const s = await engine.start();
    box.textContent = summaryText(s);
  } catch (e) {
    box.textContent = e.message;
  }
}

function summaryText(s) {
  if (!s.activities) return t("No sessions yet.");
  const parts = [t("{sessions} from {first} to {last}", {
    sessions: tn(s.activities, "{n} session", "{n} sessions", { n: f.num(s.activities) }), first: f.dateShort(s.first), last: f.dateShort(s.last),
  })];
  if (s.nights) parts.push(tn(s.nights, "{n} night", "{n} nights", { n: f.num(s.nights) }));
  return parts.join(" · ");
}

// ---------------------------------------------------------------- import
const STEPS = ["engine", "summaries", "sessions", "archive", "analyse", "save"];
const LABEL = {
  engine: () => t("Loading the analysis engine (first time: about 20 MB)"),
  summaries: (p) => t("Reading your Garmin export ({i}/{n} files)", { i: p.done + 1, n: p.total }),
  sessions: (p) => t("Analysing your sessions ({i}/{n})", { i: f.num(p.done + 1), n: f.num(p.total) }),
  archive: (p) => t("Opening the export's session archive ({i}/{n})", { i: p.done + 1, n: p.total }),
  analyse: () => t("Computing fitness, injury risk and your profile"),
  save: () => t("Saving in this browser"),
};

async function run(view, files) {
  const box = view.querySelector("#py-progress");
  const zone = view.querySelector(".py-drop");
  zone.classList.add("busy");
  box.hidden = false;
  countEvent("import-start", "Import started");
  const seen = new Map();
  const paint = (p) => {
    seen.set(p.step, p);
    const cur = STEPS.indexOf(p.step);
    box.innerHTML = `<ul class="py-plist">${STEPS.filter((s) => seen.has(s)).map((s) => {
      const st = seen.get(s), i = STEPS.indexOf(s);
      const pct = st.total ? Math.round(((st.done + 1) / st.total) * 100) : null;
      return `<li class="${i < cur ? "done" : "now"}"><span class="py-dot"></span><span>${LABEL[s](st)}</span>
        ${i === cur && pct != null ? `<i class="py-bar"><i style="width:${pct}%"></i></i>` : ""}</li>`;
    }).join("")}</ul>`;
  };
  try {
    await engine.start(paint);
    const res = await engine.importFiles(files, paint);
    if (res.activities) connect("mine");
    countEvent(!res.activities ? "import-empty" : res.export ? "import-done-export" : "import-done-fit",
      !res.activities ? "Import: no session found" : res.export ? "Import done: full Garmin export" : "Import done: session files");
    box.innerHTML = res.activities
      ? `<div class="py-done"><b>${t("Done!")}</b> <span>${summaryText(res)}</span>
          <a class="btn primary" href="#/">${t("See my Today page")}</a></div>
         ${res.export ? "" : `<p class="pf-note">${t("Sleep and HRV come with the full Garmin export (option 2).")}</p>`}`
      : `<div class="py-done warn"><b>${t("No session found in these files.")}</b>
          <span>${t("Drop .fit files, the .zip of Export Original, or the full Garmin export .zip.")}</span></div>`;
  } catch (e) {
    console.error(e);
    countEvent("import-error", "Import stopped with an error");
    box.innerHTML = `<div class="py-done warn"><b>${t("The import stopped.")}</b> <span class="muted">${f.esc(e.message)}</span></div>`;
  } finally {
    zone.classList.remove("busy");
  }
}
