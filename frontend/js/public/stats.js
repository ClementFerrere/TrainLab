// Public site: anonymous visit counting with GoatCounter (dashboard: trainlab.goatcounter.com).
// No cookie and nothing kept about the visitor: GoatCounter receives the page, the referring
// site (first page only), the browser, the screen width and the country. Pages are counted by
// route ("/load", or "/my/load" while the visitor looks at their own data), plus a few clicks as
// events ("import-done-export", "out-instagram"). Never a file, a value or anything computed
// from them. Only the built site loads count.js (scripts/build_site.py): the local preview and
// localhost count nothing. Opening the site once with #toggle-goatcounter stops counting the
// visits of that browser (for the owner's own devices).
import { SITE, source } from "./site.js";

// English page names, whatever the visitor's language, so the dashboard stays readable
const PAGES = { "": "Today", journal: "Training log", activity: "Session", profile: "Athlete profile",
  load: "Load & progress", sleep: "Sleep & recovery", yours: "Your data" };

const queue = [];
let first = true;
const counter = () => (window.goatcounter && window.goatcounter.count ? window.goatcounter : null);

function send(vars) {
  if (!SITE) return;
  const gc = counter();
  if (gc) gc.count(vars);
  else if (queue.length < 20) queue.push(vars);   // count.js loads async (and never, behind an ad blocker)
}
document.querySelector("script[data-goatcounter]")?.addEventListener("load", () => {
  const gc = counter();
  if (gc) queue.splice(0).forEach((v) => gc.count(v));
});

// One view per page opened. The external referrer goes with the first one only: the next
// pages come from the site itself.
export function countPage(name) {
  const key = Object.hasOwn(PAGES, name) ? name : "";
  const base = source() === "mine" ? "/my" : "";
  send({ path: key ? `${base}/${key}` : base || "/", title: `${PAGES[key]}${base ? " (own data)" : ""}`,
    ...(first ? {} : { referrer: "" }) });
  first = false;
}

// A click worth knowing about. Names are fixed strings chosen in the code.
export function countEvent(name, title = name) {
  send({ path: name, title, event: true, referrer: "" });
}

// Links and buttons marked data-count="name" (and optionally data-count-title) count their clicks.
addEventListener("click", (e) => {
  const el = e.target.closest?.("[data-count]");
  if (el) countEvent(el.dataset.count, el.dataset.countTitle || el.dataset.count);
}, true);
