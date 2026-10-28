// UI language. English source strings double as keys: t("Resting HR") returns the
// English text, or its French translation from locales/fr.js when the UI is in French.
// Values always go through placeholders (never concatenation), so word order can change:
//   t("{n} km this week", { n: f.km(m) })      tn(count, "{n} session", "{n} sessions")
// The language is a server setting written into <html lang> before any module runs;
// switching it reloads the page, so module-level constants may call t() too.
import FR from "./locales/fr.js";

export const LANGS = ["en", "fr"];
export const lang = document.documentElement.lang === "fr" ? "fr" : "en";
export const locale = lang === "fr" ? "fr-FR" : "en-GB";

const fill = (s, args) => (args ? s.replace(/\{(\w+)\}/g, (m, k) => String(args[k] ?? m)) : s);

export function t(s, args) {
  if (s === null || s === undefined || s === "") return "";
  s = String(s);
  return fill(lang === "fr" && Object.hasOwn(FR, s) ? FR[s] : s, args);
}

// Plurals: French uses the singular for 0 and 1, English only for 1. {n} is filled in
// unless args provides a formatted value for it.
export function tn(n, one, other, args) {
  const singular = lang === "fr" ? Math.abs(n) < 2 : Math.abs(n) === 1;
  return t(singular ? one : other, { n, ...args });
}
