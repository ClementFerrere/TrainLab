// Public site, "your data": TrainLab's own Python analysis, running in this browser
// (Pyodide) on the visitor's files. Nothing is uploaded: files are read here, the
// database lives in memory and, once an import is done, in this browser's storage.
// FIT files are decoded with Garmin's FIT SDK for JavaScript (much faster than the
// Python one under WebAssembly) and handed to backend/browser.py as plain messages.
import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs";
import { Decoder, Stream } from "https://cdn.jsdelivr.net/npm/@garmin/fitsdk@21.223.0/src/index.js";

const HOME = "/trainlab";
const DB_FILE = `${HOME}/data/sport.db`;
const DETAIL_DAYS = 730;  // export: older sessions keep their summary, not their streams
let py = null;
let B = null;

// ---------------------------------------------------------------- storage (IndexedDB)
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("trainlab", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("files");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function store(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const req = fn(db.transaction("files", mode).objectStore("files"));
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}
const saved = () => store("readonly", (s) => s.get("db"));
const save = (bytes) => store("readwrite", (s) => s.put(bytes, "db"));
const forget = () => store("readwrite", (s) => s.delete("db"));

// ---------------------------------------------------------------- engine
const call = (name, ...args) => JSON.parse(B.call(name, ...args));

async function init({ zipUrl, names }, progress) {
  if (B) return call("summary");
  progress({ step: "engine" });
  py = await loadPyodide();
  await py.loadPackage(["numpy", "pandas", "sqlite3"], { messageCallback: () => {} }).catch(() => py.loadPackage(["numpy", "pandas"]));
  const zip = await (await fetch(zipUrl)).arrayBuffer();
  py.unpackArchive(zip, "zip", { extractDir: HOME });
  py.FS.mkdirTree(`${HOME}/data`);
  const bytes = await saved().catch(() => null);
  if (bytes) py.FS.writeFile(DB_FILE, new Uint8Array(bytes));
  py.runPython(`import sys; sys.path.insert(0, "${HOME}")\nfrom backend import browser_stubs\nbrowser_stubs.install()`);
  B = py.pyimport("backend.browser");
  B.setup(JSON.stringify(names));
  return call("summary");
}

async function persist() {
  B.checkpoint();
  await save(py.FS.readFile(DB_FILE));
}

async function reset() {
  await forget();
  if (!B) return null;
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) { try { py.FS.unlink(f); } catch { /* absent */ } }
  B.setup("{}");
  return call("summary");
}

// ---------------------------------------------------------------- ZIP reading (no library)
// Central directory + local headers, ZIP64 included (exports are often several GB);
// entries are inflated on demand with the browser's DecompressionStream.
async function readZip(blob) {
  const tailLen = Math.min(blob.size, 65557);
  const tail = new DataView(await blob.slice(blob.size - tailLen).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("not a zip file");
  let count = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
  const loc = eocd - 20;
  if (loc >= 0 && tail.getUint32(loc, true) === 0x07064b50) {
    const at = Number(tail.getBigUint64(loc + 8, true));
    const z = new DataView(await blob.slice(at, at + 56).arrayBuffer());
    if (z.getUint32(0, true) === 0x06064b50) {
      count = Number(z.getBigUint64(32, true)); cdSize = Number(z.getBigUint64(40, true)); cdOff = Number(z.getBigUint64(48, true));
    }
  }
  const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
  const utf8 = new TextDecoder();
  const entries = [];
  for (let p = 0, k = 0; k < count && p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50; k++) {
    const method = cd.getUint16(p + 10, true);
    let csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true), off = cd.getUint32(p + 42, true);
    const nlen = cd.getUint16(p + 28, true), elen = cd.getUint16(p + 30, true), clen = cd.getUint16(p + 32, true);
    const name = utf8.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen));
    for (let e = p + 46 + nlen; e + 4 <= p + 46 + nlen + elen;) {
      const id = cd.getUint16(e, true), sz = cd.getUint16(e + 2, true);
      if (id === 0x0001) {
        let q = e + 4;
        if (usize === 0xffffffff) { usize = Number(cd.getBigUint64(q, true)); q += 8; }
        if (csize === 0xffffffff) { csize = Number(cd.getBigUint64(q, true)); q += 8; }
        if (off === 0xffffffff) off = Number(cd.getBigUint64(q, true));
      }
      e += 4 + sz;
    }
    entries.push({ name, method, csize, usize, off });
    p += 46 + nlen + elen + clen;
  }
  return { blob, entries };
}

async function entryBlob(zip, en) {
  const h = new DataView(await zip.blob.slice(en.off, en.off + 30).arrayBuffer());
  if (h.getUint32(0, true) !== 0x04034b50) throw new Error("damaged zip file");
  const start = en.off + 30 + h.getUint16(26, true) + h.getUint16(28, true);
  const raw = zip.blob.slice(start, start + en.csize);
  if (en.method === 0) return raw;
  if (en.method !== 8) throw new Error("unsupported zip compression");
  return new Response(raw.stream().pipeThrough(new DecompressionStream("deflate-raw"))).blob();
}

// ---------------------------------------------------------------- FIT
const RECORD = new Set(["timestamp", "distance", "positionLat", "positionLong", "enhancedAltitude", "altitude", "enhancedSpeed",
  "speed", "heartRate", "cadence", "fractionalCadence", "power", "temperature", "verticalOscillation", "stanceTime",
  "stepLength", "verticalRatio", "enhancedRespirationRate"]);
const snake = (k) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

// JS SDK message -> Python SDK shape: snake_case names, dates as epoch ms
function plain(row, keep) {
  const o = {};
  for (const [k, v] of Object.entries(row)) {
    if (keep && !keep.has(k)) continue;
    if (v instanceof Date) o[snake(k)] = v.getTime();
    else if (typeof v === "number" || typeof v === "boolean") o[snake(k)] = v;
    else if (typeof v === "string") o[snake(k)] = k === "sport" || k === "subSport" ? snake(v) : v;
  }
  return o;
}

function decodeFit(bytes) {
  const decoder = new Decoder(Stream.fromByteArray(bytes));
  if (!decoder.isFIT()) return null;
  return decoder.read({ includeUnknownData: true, mergeHeartRates: true }).messages;
}

const localDay = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// One FIT file. Returns "activity", "hrv", "old" or "skip".
function importFit(bytes, ctx) {
  let m;
  try { m = decodeFit(bytes); } catch { return "skip"; }
  if (!m) return "skip";
  for (const h of m.hrvStatusSummaryMesgs || []) {
    const r = plain(h);
    if (r.timestamp && !ctx.hrvDays.has(localDay(r.timestamp))) ctx.hrv.push({ ...r, date: localDay(r.timestamp) });
  }
  const type = m.fileIdMesgs?.[0]?.type;
  const sessions = m.sessionMesgs || [];
  if ((type && type !== "activity") || !sessions.length) return m.hrvStatusSummaryMesgs ? "hrv" : "skip";
  const start = sessions[0].startTime?.getTime?.();
  if (ctx.cutoff && start && start < ctx.cutoff) return "old";
  const payload = {
    messages: {
      record_mesgs: (m.recordMesgs || []).map((r) => plain(r, RECORD)),
      session_mesgs: sessions.map((r) => plain(r)),
      lap_mesgs: (m.lapMesgs || []).map((r) => plain(r)),
      activity_mesgs: (m.activityMesgs || []).map((r) => plain(r)),
      140: (m["140"] || []).map((r) => plain(r)),
    },
    tz_offset_min: start ? -new Date(start).getTimezoneOffset() : null,
  };
  call("import_fit", JSON.stringify(payload));
  return "activity";
}

// ---------------------------------------------------------------- import
const EXPORT_JSON = [["uds", /^udsfile_.*\.json$/], ["activities", /summarizedactivities.*\.json$/], ["sleep", /sleepdata.*\.json$/],
  ["health", /healthstatusdata.*\.json$/]];

async function importFiles({ files }, progress) {
  const fits = [], nested = [], json = [];
  for (const file of files) {
    const name = file.name.toLowerCase();
    if (name.endsWith(".fit")) fits.push({ get: async () => file });
    else if (name.endsWith(".zip")) {
      const zip = await readZip(file);
      for (const en of zip.entries) {
        const base = en.name.toLowerCase().split("/").pop();
        if (!base || en.name.endsWith("/")) continue;
        if (base.endsWith(".fit")) fits.push({ get: () => entryBlob(zip, en) });
        else if (base.endsWith(".zip")) nested.push({ get: () => entryBlob(zip, en) });
        else {
          const kind = EXPORT_JSON.find(([, rx]) => rx.test(base));
          if (kind) json.push({ kind: kind[0], get: () => entryBlob(zip, en) });
        }
      }
    }
  }
  const isExport = json.length > 0;
  const ctx = { hrv: [], hrvDays: new Set(), cutoff: isExport ? Date.now() - DETAIL_DAYS * 864e5 : null };
  const counts = { activities: 0, nights: 0, fit: 0, skipped: 0 };

  json.sort((a, b) => EXPORT_JSON.findIndex(([k]) => k === a.kind) - EXPORT_JSON.findIndex(([k]) => k === b.kind));
  for (let i = 0; i < json.length; i++) {
    progress({ step: "summaries", done: i, total: json.length });
    const n = call("import_export_json", json[i].kind, await (await json[i].get()).text());
    if (json[i].kind === "activities") counts.activities += n;
    if (json[i].kind === "sleep") counts.nights += n;
  }
  call("wellness_days").forEach((d) => ctx.hrvDays.add(d));

  // loose FIT files first, then each nested archive of the export, one at a time (memory)
  let done = 0, total = fits.length;
  const run = async (list) => {
    for (const item of list) {
      progress({ step: "sessions", done: done++, total });
      const res = importFit(new Uint8Array(await (await item.get()).arrayBuffer()), ctx);
      if (res === "activity") counts.fit++;
      else if (res === "old") counts.skipped++;
    }
  };
  await run(fits);
  for (let i = 0; i < nested.length; i++) {
    progress({ step: "archive", done: i, total: nested.length });
    const zip = await readZip(await nested[i].get());
    const inner = zip.entries.filter((en) => en.name.toLowerCase().endsWith(".fit")).map((en) => ({ get: () => entryBlob(zip, en) }));
    total += inner.length;
    await run(inner);
  }
  if (ctx.hrv.length) call("import_hrv_status", JSON.stringify(ctx.hrv));

  progress({ step: "analyse" });
  const summary = call("finish");
  progress({ step: "save" });
  await persist();
  return { ...summary, counts, export: isExport };
}

// ---------------------------------------------------------------- messages
const OPS = {
  init,
  import: importFiles,
  api: ({ method, url, body }) => JSON.parse(B.api(method, url, body === undefined ? "" : JSON.stringify(body))),
  reset,
};

self.onmessage = async ({ data: { id, op, args } }) => {
  const progress = (p) => self.postMessage({ id, progress: p });
  try {
    self.postMessage({ id, ok: true, result: await OPS[op](args || {}, progress) });
  } catch (e) {
    self.postMessage({ id, ok: false, error: String(e?.message || e) });
  }
};
