"""Publish dist/site (scripts/build_site.py) on the gh-pages branch, served by GitHub Pages.

    .venv\\Scripts\\python scripts\\build_site.py
    .venv\\Scripts\\python scripts\\deploy_site.py

The branch holds a single commit, replaced at each deploy: the site has no history to
keep, and old builds don't pile up in the repository. The working tree, the index and
the current branch are left untouched (a separate index file is used).
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "dist" / "site"


def git(*args: str, env: dict | None = None, cwd: Path = ROOT) -> str:
    return subprocess.run(["git", *args], cwd=cwd, env=env, check=True, capture_output=True, text=True).stdout.strip()


def main() -> None:
    if not (SITE / "index.html").exists():
        sys.exit("dist/site is missing: run scripts/build_site.py first")
    git_dir = Path(git("rev-parse", "--absolute-git-dir"))
    index = git_dir / "gh-pages-index"
    env = {**os.environ, "GIT_INDEX_FILE": str(index), "GIT_DIR": str(git_dir), "GIT_WORK_TREE": str(SITE)}
    try:
        index.unlink(missing_ok=True)
        git("add", "--all", "--force", ".", env=env, cwd=SITE)
        tree = git("write-tree", env=env, cwd=SITE)
        version = next((SITE / "assets").iterdir()).name
        commit = git("commit-tree", tree, "-m", f"Public site {version}", env=env, cwd=SITE)
    finally:
        index.unlink(missing_ok=True)
    git("push", "--force", "origin", f"{commit}:refs/heads/gh-pages")
    print(f"Published {version} on gh-pages ({commit[:10]})")


if __name__ == "__main__":
    main()
