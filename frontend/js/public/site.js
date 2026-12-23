// Public site: where API answers come from. "demo" = the sample athlete's snapshots,
// "mine" = the visitor's own files, analysed in this browser by a worker running
// TrainLab's Python backend. On the local server (the /public preview) neither
// applies: the real API answers, and this module only reports SITE = null.
import { setTransport } from "../api.js";
import { t } from "../i18n.js";
import { demoApi } from "./snapshot.js";

export const SITE = window.TRAINLAB_SITE || null;
const KEY = "trainlab.source";

export const source = () => (SITE && localStorage.getItem(KEY) === "mine" ? "mine" : "demo");

let worker = null;
let seq = 0;
const pending = new Map();

function rpc(op, args, onProgress) {
  if (!worker) {
    worker = new Worker(new URL("./mine_worker.js", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => {
      const p = pending.get(data.id);
      if (!p) return;
      if (data.progress) { p.onProgress?.(data.progress); return; }
      pending.delete(data.id);
      if (data.ok) p.res(data.result); else p.rej(new Error(data.error));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.rej(new Error(e.message || t("The analysis engine stopped.")));
      pending.clear();
    };
  }
  return new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej, onProgress });
    worker.postMessage({ id, op, args });
  });
}

// Names given to sessions that come without one (FIT files), in the visitor's language
function names() {
  return {
    parts: { morning: t("Morning {sport}"), afternoon: t("Afternoon {sport}"), evening: t("Evening {sport}"), night: t("Night {sport}") },
    sports: { run: t("Run"), bike: t("Ride"), swim: t("Swim"), strength: t("Strength"), racket: t("Racket session"), other: t("Workout") },
  };
}

export const engine = {
  start: (onProgress) => rpc("init", { zipUrl: new URL(`${SITE.assets}py/trainlab.zip`, document.baseURI).href, names: names() }, onProgress),
  importFiles: (files, onProgress) => rpc("import", { files: [...files] }, onProgress),
  reset: () => rpc("reset"),
};

async function mineApi(method, url, body) {
  const r = await rpc("api", { method, url, body });
  if (r.status >= 400) throw new Error(`${r.status} ${t(r.body?.detail || "")}`);
  return r.body;
}

// Called once at startup, and again when the visitor switches between the two.
export function connect(src = source()) {
  if (!SITE) return;
  localStorage.setItem(KEY, src);
  setTransport(src === "mine" ? mineApi : demoApi);
  dispatchEvent(new CustomEvent("trainlab:source", { detail: src }));
}
