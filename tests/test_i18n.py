"""Translation checks (no browser, no Node):

  - every literal passed to t() / tn() in the frontend has a French translation;
  - every label or message the backend sends has one too;
  - placeholders match between English and French;
  - no French is left in the code outside the locale files.

    .venv\\Scripts\\python tests\\test_i18n.py
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
JS = ROOT / "frontend" / "js"
LOCALES = JS / "locales" / "fr"

FRENCH_CHARS = re.compile(r"[àâçéèêëîïôûùüœÀÂÇÉÈÊËÎÏÔÛÙÜŒ]")
# where French may legitimately appear: the translations themselves, fmt.js month names
FRENCH_OK = {JS / "fmt.js"}


def load_locale(path: Path) -> dict[str, str]:
    """Locale files are a JSON object after `export default` (full-line // comments allowed)."""
    text = "\n".join(l for l in path.read_text(encoding="utf-8").splitlines() if not l.strip().startswith("//"))
    text = text.strip().removeprefix("export default").strip().removesuffix(";")
    text = re.sub(r",\s*}\s*$", "}", text)
    try:
        return json.loads(text)
    except json.JSONDecodeError as e:
        raise AssertionError(f"{path.relative_to(ROOT)}: not valid JSON after `export default` ({e})") from None


def js_string_args(src: str, fn: str):
    """Yield (line, args) for each call fn(...): an argument that is a single plain string
    literal comes back as its text, anything else (variables, `${}` templates) as None."""
    for m in re.finditer(rf"(?<![\w.$]){fn}\(", src):
        i, depth, args, tokens = m.end(), 0, [], []
        while i < len(src):
            c = src[i]
            if c in "\"'`":
                j, buf = i + 1, []
                while src[j] != c:
                    if src[j] == "\\":
                        buf.append({"n": "\n", "t": "\t"}.get(src[j + 1], src[j + 1]))
                        j += 2
                        continue
                    buf.append(src[j])
                    j += 1
                s = "".join(buf)
                tokens.append(None if c == "`" and "${" in s else s)
                i = j + 1
                continue
            if c in ")]}" and depth == 0 or c == "," and depth == 0:
                args.append(tokens[0] if len(tokens) == 1 and isinstance(tokens[0], str) else None)
                if c != ",":
                    break
                tokens, i = [], i + 1
                continue
            depth += c in "([{"
            depth -= c in ")]}"
            if not c.isspace():
                tokens.append(False)  # code: the argument is not a plain literal
            i += 1
        yield src.count("\n", 0, m.start()) + 1, args


def placeholders(s: str) -> set[str]:
    return set(re.findall(r"\{(\w+)\}", s))


def backend_strings() -> set[str]:
    from backend.analytics import lab, matrix, ml, performance, predict, readiness

    out = set()
    for label, _unit, group in lab.VARIABLES.values():
        out |= {label, group}
    out |= set(ml.LABELS.values()) | set(ml.FEEL_LABELS.values()) | set(ml.FEEL3.values())
    out |= {v[0] for v in ml.DAILY_TARGETS.values()} | {v[0] for v in ml.CONDITIONS.values()}
    out |= {v[0] for v in ml._reg_models().values()} | {v[0] for v in ml._clf_models().values()}
    for label, desc, unit in matrix.AXES.values():
        out |= {label, desc} | ({unit} if " " in unit else set())
    out |= set(matrix.ARCHETYPES.values()) | set(readiness.LABELS.values()) | set(predict.MODELS.values())
    out |= {z["label"] for z in performance.training_paces(50)}
    # literal messages and labels written in the backend sources
    pats = [r'_say\("\w+", "([^"]+)"', r'message="([^"]+)"', r'AuthError\("([^"]+)"\)', r'HTTPException\(\d+, "([^"]+)"\)',
            r'"label": "([^"]+)"', r'return "\w+", "([^"]+)"', r'"label": MODELS\.get\(m, "([^"]+)"\)',
            r'\("(Same as the previous night|Average of the last 7 nights)"']
    for path in (ROOT / "backend").rglob("*.py"):
        src = path.read_text(encoding="utf-8")
        for p in pats:
            out |= set(re.findall(p, src))
        for m in re.finditer(r'note = \("([^"]+)"\s+if div < 0 else "([^"]+)"\)', src, re.S):
            out |= set(m.groups())
        for m in re.finditer(r'return "\w+", "([^"]+)" if [^"]+ else "([^"]+)"', src):
            out |= set(m.groups())
    return {s for s in out if s and s != "—"}


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # Windows consoles default to cp1252
    fr: dict[str, str] = {}
    problems: list[str] = []
    for path in sorted(LOCALES.glob("*.js")):
        for k, v in load_locale(path).items():
            if placeholders(k) != placeholders(v):
                problems.append(f"{path.name}: placeholders differ: {k!r} -> {v!r}")
            fr[k] = v

    used = 0
    sources = [p for p in JS.rglob("*.js") if LOCALES.parent not in p.parents]
    for path in sources:
        # full-line comments may show t() examples; blank them, keeping line numbers
        src = "\n".join("" if l.lstrip().startswith("//") else l for l in path.read_text(encoding="utf-8").splitlines())
        rel = path.relative_to(ROOT)
        for fn, idx in (("t", [0]), ("tn", [1, 2])):
            for line, args in js_string_args(src, fn):
                for i in idx:
                    key = args[i] if i < len(args) else None
                    if key is None:
                        continue
                    used += 1
                    if key not in fr:
                        problems.append(f"{rel}:{line}: no French for {key!r}")
    for page in ("index.html", "public.html"):
        html = (ROOT / "frontend" / page).read_text(encoding="utf-8")
        for key in re.findall(r"<span data-i18n>([^<]+)</span>", html):
            key = key.replace("&amp;", "&")
            if key not in fr:
                problems.append(f"{page}: no French for {key!r}")

    for key in sorted(backend_strings()):
        if key not in fr:
            problems.append(f"backend: no French for {key!r}")

    code = [*sources, ROOT / "frontend" / "index.html", ROOT / "frontend" / "public.html", *(ROOT / "backend").rglob("*.py"), *(ROOT / "scripts").rglob("*.py"),
            *(ROOT / "tests").rglob("*.py")]
    for path in code:
        if path in FRENCH_OK or path == Path(__file__).resolve():
            continue
        for n, l in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if FRENCH_CHARS.search(l):
                problems.append(f"{path.relative_to(ROOT)}:{n}: French text left in code: {l.strip()[:90]}")

    if problems:
        print("\n".join(problems))
        sys.exit(f"FAILED — {len(problems)} problem(s)")
    print(f"OK — {used} translated literals, {len(fr)} French entries")


if __name__ == "__main__":
    main()
