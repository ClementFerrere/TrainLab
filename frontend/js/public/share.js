// Public edition — the shareable runner card: a 1080 x 1920 image (story format) of the runner
// type, the overall rating and the six abilities, with the site's address. Drawn on a canvas in
// this browser from the numbers already on the Profile page: nothing is sent anywhere. On a
// phone the system share sheet sends it to a story or a chat; elsewhere it downloads.
import { t } from "../i18n.js";
import { countEvent } from "./stats.js";

const W = 1080, H = 1920;
const C = { page: "#090b0f", card: "#11141a", text1: "#eef0f4", text2: "#b3b8c4", text3: "#7c8291", grid: "#2a3040",
  accent: "#c8f560", run: "#3987e5", runLight: "#6da7ec" };
const URL_TEXT = "trainlab-app.github.io";
const FILE = "trainlab-runner-card.png";

const css = (name, fallback) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

// the site's flask logo (public.html), drawn with paths so the canvas never gets tainted
function logo(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 32, size / 32);
  ctx.beginPath();
  ctx.roundRect(0, 0, 32, 32, 8);
  ctx.fillStyle = "#171b23";
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = "rgba(255,255,255,0.14)";
  ctx.stroke();
  ctx.save();
  ctx.clip(new Path2D("M13.6 6.2v6L8.6 21.4a2.6 2.6 0 0 0 2.3 3.9h10.2a2.6 2.6 0 0 0 2.3-3.9L18.4 12.2v-6Z"));
  ctx.fillStyle = "rgba(200,245,96,0.3)";
  ctx.fill(new Path2D("M0 19.8H12L13.5 16.3L15.5 22.3L17 18.8L17.9 19.8H32V40H0Z"));
  ctx.strokeStyle = C.accent;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  ctx.stroke(new Path2D("M0 19.8H12L13.5 16.3L15.5 22.3L17 18.8L17.9 19.8H32"));
  ctx.restore();
  ctx.strokeStyle = C.text1;
  ctx.lineWidth = 1.9;
  ctx.lineCap = "round";
  ctx.stroke(new Path2D("M13.6 6.2v6L8.6 21.4a2.6 2.6 0 0 0 2.3 3.9h10.2a2.6 2.6 0 0 0 2.3-3.9L18.4 12.2v-6M12 6.2h8"));
  ctx.restore();
}

function wrap(ctx, text, maxWidth) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

// card = { sample, name, tag, overall, strength, weakness, axes: [{ label, rating }] }
export function drawCard(card) {
  const display = css("--font-display", "system-ui, sans-serif");
  const body = css("--font", "system-ui, sans-serif");
  const mono = '"Cascadia Code", Consolas, ui-monospace, monospace';
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const spaced = (px) => { if ("letterSpacing" in ctx) ctx.letterSpacing = `${px}px`; };

  // background: the site's page colour, two soft glows, the dot grid of the reels
  ctx.fillStyle = C.page;
  ctx.fillRect(0, 0, W, H);
  for (const [x, y, r, col] of [[W, 0, 1100, "rgba(200,245,96,0.10)"], [0, H * 0.62, 1000, "rgba(57,135,229,0.13)"]]) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }
  ctx.fillStyle = "rgba(255,255,255,0.035)";
  for (let y = 20; y < H; y += 40) for (let x = 20; x < W; x += 40) ctx.fillRect(x - 1.5, y - 1.5, 3, 3);

  // brand
  logo(ctx, 90, 120, 86);
  ctx.fillStyle = C.text1;
  ctx.font = `600 54px ${display}`;
  ctx.textBaseline = "middle";
  ctx.fillText("TrainLab", 200, 164);

  // type
  ctx.textBaseline = "alphabetic";
  ctx.font = `600 34px ${body}`;
  spaced(6);
  ctx.fillStyle = C.text3;
  ctx.fillText((card.sample ? t("Sample athlete · runner type") : t("My runner type")).toUpperCase(), 90, 330);
  spaced(4);
  let size = 200;
  const name = card.name.toUpperCase();
  do { ctx.font = `800 ${size}px ${display}`; size -= 6; } while (ctx.measureText(name).width > W - 180 && size > 80);
  const nw = ctx.measureText(name).width;
  const grad = ctx.createLinearGradient(90, 0, 90 + nw, 0);
  grad.addColorStop(0, C.text1);
  grad.addColorStop(1, C.run);
  ctx.fillStyle = grad;
  ctx.fillText(name, 90, 520);
  spaced(0);
  let tagSize = 42, lines;
  do { ctx.font = `400 ${tagSize}px ${body}`; lines = wrap(ctx, card.tag, W - 180); tagSize -= 3; } while (lines.length > 2 && tagSize > 30);
  ctx.fillStyle = C.text1;
  lines.slice(0, 2).forEach((l, i) => ctx.fillText(l, 90, 600 + i * 56));

  // overall rating + strength / weakness
  const oy = 730;
  ctx.fillStyle = "rgba(17,20,26,0.85)";
  ctx.strokeStyle = "rgba(255,255,255,0.10)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(90, oy - 10, W - 180, 190, 32);
  ctx.fill();
  ctx.stroke();
  ctx.font = `700 120px ${display}`;
  ctx.fillStyle = C.text1;
  const ov = card.overall == null ? "–" : String(card.overall);
  ctx.fillText(ov, 130, oy + 125);
  const ow = ctx.measureText(ov).width;
  ctx.font = `500 32px ${body}`;
  ctx.fillStyle = C.text3;
  ctx.fillText("/100", 140 + ow, oy + 125);
  ctx.fillText(t("overall rating"), 134, oy + 162);
  ctx.font = `500 34px ${body}`;
  const sx = 560;
  if (card.strength) {
    ctx.fillStyle = C.text3;
    ctx.fillText(t("Main strength"), sx, oy + 62);
    ctx.fillStyle = C.text1;
    ctx.font = `700 44px ${display}`;
    ctx.fillText(card.strength, sx, oy + 112);
  }
  if (card.weakness) {
    ctx.font = `500 30px ${body}`;
    ctx.fillStyle = C.text3;
    ctx.fillText(`${t("To work on:")} `, sx, oy + 160);
    const lw = ctx.measureText(`${t("To work on:")} `).width;
    ctx.fillStyle = C.text2;
    ctx.fillText(card.weakness, sx + lw, oy + 160);
  }

  // abilities radar
  const axes = card.axes.filter((a) => a.rating != null);
  const cx = W / 2, cy = 1268, R = 230;
  if (axes.length >= 3) {
    const pt = (i, v) => {
      const a = -Math.PI / 2 - (2 * Math.PI * i) / axes.length;   // counter-clockwise, as the Profile page's radar
      return [cx + Math.cos(a) * R * v, cy + Math.sin(a) * R * v];
    };
    ctx.lineWidth = 2;
    ctx.strokeStyle = C.grid;
    for (const k of [0.25, 0.5, 0.75, 1]) {
      ctx.beginPath();
      axes.forEach((_, i) => { const [x, y] = pt(i, k); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath();
      ctx.stroke();
    }
    axes.forEach((_, i) => { const [x, y] = pt(i, 1); ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke(); });
    ctx.beginPath();
    axes.forEach((a, i) => { const [x, y] = pt(i, Math.max(0.03, a.rating / 100)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.closePath();
    ctx.fillStyle = "rgba(57,135,229,0.28)";
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.lineJoin = "round";
    ctx.strokeStyle = C.runLight;
    ctx.stroke();
    axes.forEach((a, i) => {
      const [x, y] = pt(i, Math.max(0.03, a.rating / 100));
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, 2 * Math.PI);
      ctx.fillStyle = C.runLight;
      ctx.fill();
      // labels outside the web: name, then the rating
      const [lx, ly] = pt(i, 1.28);
      ctx.textAlign = Math.abs(lx - cx) < 20 ? "center" : lx > cx ? "left" : "right";
      const nx = ctx.textAlign === "left" ? lx - 26 : ctx.textAlign === "right" ? lx + 26 : lx;
      ctx.font = `500 30px ${body}`;
      ctx.fillStyle = C.text2;
      ctx.fillText(a.label, nx, ly - 6);
      ctx.font = `700 44px ${display}`;
      ctx.fillStyle = C.text1;
      ctx.fillText(String(a.rating), nx, ly + 40);
    });
    ctx.textAlign = "left";
  }

  // the question and the address
  ctx.textAlign = "center";
  ctx.font = `700 60px ${display}`;
  ctx.fillStyle = C.text1;
  ctx.fillText(t("What's YOUR runner type?"), cx, 1712);
  ctx.font = `700 52px ${mono}`;
  ctx.fillStyle = C.accent;
  ctx.fillText(URL_TEXT, cx, 1778);
  ctx.font = `400 28px ${body}`;
  ctx.fillStyle = C.text3;
  ctx.fillText(t("free · from your watch files · nothing uploaded"), cx, 1832);
  ctx.textAlign = "left";
  return canvas;
}

const toBlob = (canvas) => new Promise((res) => canvas.toBlob(res, "image/png"));

function download(blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = FILE;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

// Opens the card in a dialog. The image is built first, so the Share button can call the share
// sheet straight from its own click (Safari refuses it after a long wait).
export async function openCard(card) {
  countEvent(card.sample ? "card-preview" : "card-open", card.sample ? "Runner card: sample preview" : "Runner card: opened");
  const blob = await toBlob(drawCard(card));
  const file = new File([blob], FILE, { type: "image/png" });
  const text = t("My runner type: {type} ({score}/100). What's yours? Free, in your browser:", { type: card.name, score: card.overall ?? "–" });
  const shareData = { files: [file], title: "TrainLab", text: `${text} https://${URL_TEXT}` };
  const canShare = !card.sample && !!navigator.canShare?.(shareData);
  const src = URL.createObjectURL(blob);

  const dlg = document.createElement("dialog");
  dlg.className = "pc-share";
  dlg.innerHTML = `
    <img src="${src}" alt="${t("Your runner card")}">
    <p class="muted">${card.sample
      ? t("This is the sample athlete's card. Load your own files to get yours.")
      : t("Post it in your story or send it to your running friends: it shows your ratings, nothing else.")}</p>
    <div class="pc-share-actions">
      ${card.sample ? `<a class="btn primary" href="#/yours" data-count="cta-card-yours" data-count-title="Runner card: get my own">${t("Get my own card")}</a>`
        : `${canShare ? `<button class="btn primary" data-act="share">${t("Share")}</button>` : ""}
           <button class="btn${canShare ? "" : " primary"}" data-act="download">${t("Download")}</button>`}
      <button class="btn" data-act="close">${t("Close")}</button>
    </div>`;
  document.body.appendChild(dlg);
  const close = () => { dlg.close(); dlg.remove(); URL.revokeObjectURL(src); };
  dlg.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (e.target === dlg || act === "close" || e.target.closest("a[href]")) return close();
    if (act === "download") { countEvent("card-download", "Runner card: downloaded"); download(blob); }
    if (act === "share") {
      try {
        await navigator.share(shareData);
        countEvent("card-shared", "Runner card: shared");
      } catch (err) {
        if (err.name !== "AbortError") download(blob);
      }
    }
  });
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dlg.showModal();
}
