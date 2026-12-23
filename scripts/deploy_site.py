"""Publish dist/site (scripts/build_site.py) on https://trainlab-app.github.io/.

    .venv\\Scripts\\python scripts\\build_site.py
    .venv\\Scripts\\python scripts\\deploy_site.py

The site lives in its own repository, trainlab-app/trainlab-app.github.io (an organization
site, served at the root of the domain), separate from this source repository. Its main
branch holds a single commit, replaced at each deploy: the site has no history to keep,
old builds don't pile up, and only the built files are sent (never this repository's
history). Commits are signed "TrainLab" rather than with the local git identity. The
working tree, the index and the current branch are left untouched (a separate index file
is used).
"""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "dist" / "site"
REPO = "https://github.com/trainlab-app/trainlab-app.github.io.git"
BRANCH = "main"
URL = "https://trainlab-app.github.io/"
AUTHOR = {"GIT_AUTHOR_NAME": "TrainLab", "GIT_AUTHOR_EMAIL": "site@trainlab-app.github.io",
          "GIT_COMMITTER_NAME": "TrainLab", "GIT_COMMITTER_EMAIL": "site@trainlab-app.github.io"}


def git(*args: str, env: dict | None = None, cwd: Path = ROOT) -> str:
    return subprocess.run(["git", *args], cwd=cwd, env=env, check=True, capture_output=True, text=True).stdout.strip()


def main() -> None:
    if not (SITE / "index.html").exists():
        sys.exit("dist/site is missing: run scripts/build_site.py first")
    git_dir = Path(git("rev-parse", "--absolute-git-dir"))
    index = git_dir / "site-index"
    env = {**os.environ, **AUTHOR, "GIT_INDEX_FILE": str(index), "GIT_DIR": str(git_dir), "GIT_WORK_TREE": str(SITE)}
    try:
        index.unlink(missing_ok=True)
        git("add", "--all", "--force", ".", env=env, cwd=SITE)
        tree = git("write-tree", env=env, cwd=SITE)
        version = next((SITE / "assets").iterdir()).name
        commit = git("commit-tree", tree, "-m", f"Public site {version}", env=env, cwd=SITE)
    finally:
        index.unlink(missing_ok=True)
    git("push", "--force", REPO, f"{commit}:refs/heads/{BRANCH}")
    print(f"Published {version} on {URL} ({commit[:10]})")


if __name__ == "__main__":
    main()
