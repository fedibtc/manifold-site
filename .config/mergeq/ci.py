#!/usr/bin/env python3
"""Zero-secret merge-queue CI entrypoint for fedibtc/manifold-site.

Stdlib-only Python 3 validator for the static GitHub Pages site (manifold.fedi.xyz):
  - Verifies CNAME and site.webmanifest (valid JSON + referenced icon files exist)
  - Verifies all HTML pages are valid UTF-8 with balanced document structure
  - Verifies all local href/src/poster asset & page references exist (including
    GitHub Pages extensionless routes like /guardian-guide -> guardian-guide.html)
  - Verifies all local #fragment links target an existing id="..." on the destination page
  - Checks JS files are valid UTF-8 (and runs `node --check` when node is available)
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
import sys
import time
from collections.abc import Awaitable, Callable
from html.parser import HTMLParser
from pathlib import Path

SCRIPT_PATH = Path(__file__).resolve()
REPO_ROOT = SCRIPT_PATH.parents[2]

REQUIRED_HTML_PAGES = (
    "index.html",
    "guardian-guide.html",
    "peerbadge-request.html",
)


class StepFailure(Exception):
    """Raised when a CI step fails with a specific non-zero exit code."""

    def __init__(self, returncode: int, message: str = "") -> None:
        super().__init__(message)
        self.returncode = returncode if returncode != 0 else 1


class PageInspector(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.ids: set[str] = set()
        self.refs: list[tuple[str, str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr_map = dict(attrs)
        elem_id = attr_map.get("id")
        if elem_id:
            self.ids.add(elem_id)
        for attr in ("href", "src", "poster"):
            val = attr_map.get(attr)
            if val:
                self.refs.append((tag, attr, val))


async def run_step(name: str, fn: Callable[[], Awaitable[None]]) -> int:
    print(f"==> {name}", flush=True)
    start = time.monotonic()
    try:
        await fn()
    except StepFailure as exc:
        elapsed = time.monotonic() - start
        if str(exc):
            print(f"ERROR: {exc}", file=sys.stderr, flush=True)
        print(
            f"[FAIL] {name} (exit={exc.returncode}, {elapsed:.2f}s)",
            file=sys.stderr,
            flush=True,
        )
        return exc.returncode
    except Exception as exc:
        elapsed = time.monotonic() - start
        print(f"ERROR: {exc}", file=sys.stderr, flush=True)
        print(f"[FAIL] {name} (exit=1, {elapsed:.2f}s)", file=sys.stderr, flush=True)
        return 1
    elapsed = time.monotonic() - start
    print(f"[PASS] {name} ({elapsed:.2f}s)", flush=True)
    return 0


async def check_cname_and_manifest() -> None:
    cname = REPO_ROOT / "CNAME"
    if not cname.is_file():
        raise StepFailure(1, "CNAME file is missing")
    cname_val = cname.read_text(encoding="utf-8").strip()
    if not cname_val or "://" in cname_val or "\n" in cname_val or " " in cname_val:
        raise StepFailure(1, f"invalid CNAME value: {cname_val!r}")

    manifest_path = REPO_ROOT / "site.webmanifest"
    if not manifest_path.is_file():
        raise StepFailure(1, "site.webmanifest is missing")
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise StepFailure(1, f"site.webmanifest is invalid JSON: {exc}") from exc

    icons = manifest.get("icons")
    if not isinstance(icons, list) or not icons:
        raise StepFailure(1, "site.webmanifest missing icons list")
    for icon in icons:
        src = icon.get("src") if isinstance(icon, dict) else None
        if not src or not (REPO_ROOT / src.lstrip("/")).is_file():
            raise StepFailure(1, f"site.webmanifest icon missing on disk: {src!r}")

    print(f"OK: CNAME={cname_val} and site.webmanifest ({len(icons)} icons)", flush=True)


async def check_html_and_links() -> None:
    for required in REQUIRED_HTML_PAGES:
        p = REPO_ROOT / required
        if not p.is_file() or p.stat().st_size == 0:
            raise StepFailure(1, f"required HTML page missing or empty: {required}")

    html_files = sorted(
        p
        for p in REPO_ROOT.rglob("*.html")
        if ".git" not in p.parts and ".config" not in p.parts
    )
    if not html_files:
        raise StepFailure(1, "no HTML files found")

    pages: dict[str, PageInspector] = {}
    for p in html_files:
        rel_name = p.relative_to(REPO_ROOT).as_posix()
        text = p.read_text(encoding="utf-8")
        low = text.lower()
        for token in ("<!doctype html>", "<head>", "</head>", "<body>", "</body>", "</html>"):
            if token not in low:
                raise StepFailure(1, f"{rel_name} missing required token {token}")
        inspector = PageInspector()
        inspector.feed(text)
        inspector.close()
        pages[rel_name] = inspector

    errors: list[str] = []
    checked_refs = 0
    for rel_name, inspector in pages.items():
        page_dir = Path(rel_name).parent
        for tag, attr, val in inspector.refs:
            if val.startswith(
                ("http://", "https://", "mailto:", "tel:", "data:", "javascript:")
            ):
                continue
            checked_refs += 1
            path_part, _, frag = val.partition("#")
            path_part = path_part.split("?", 1)[0]

            target_page: str | None = None
            if not path_part:
                target_page = rel_name
            elif path_part == "/":
                target_page = "index.html"
            else:
                if path_part.startswith("/"):
                    rel_target = Path(path_part.lstrip("/"))
                else:
                    rel_target = (page_dir / path_part)
                cand = (REPO_ROOT / rel_target).resolve()
                try:
                    cand_rel = cand.relative_to(REPO_ROOT).as_posix()
                except ValueError:
                    errors.append(f"{rel_name}: <{tag} {attr}={val!r}> escapes repo root")
                    continue

                if cand.is_file():
                    target_page = cand_rel if cand_rel in pages else None
                elif cand.with_suffix(".html").is_file():
                    target_page = f"{cand_rel}.html"
                elif (cand / "index.html").is_file():
                    target_page = f"{cand_rel}/index.html"
                else:
                    errors.append(f"{rel_name}: <{tag} {attr}={val!r}> target not found")
                    continue

            if frag and target_page is not None and target_page in pages:
                if frag not in pages[target_page].ids:
                    errors.append(
                        f"{rel_name}: <{tag} {attr}={val!r}> fragment #{frag} not found in {target_page}"
                    )

    if errors:
        raise StepFailure(1, "broken local references:\n  - " + "\n  - ".join(errors))

    print(
        f"OK: validated {len(pages)} HTML pages and {checked_refs} local references",
        flush=True,
    )


async def check_assets() -> None:
    js_files = sorted(
        p
        for p in (REPO_ROOT / "assets").rglob("*.js")
        if "vendor" not in p.parts
    )
    node_bin = shutil.which("node")
    for js in js_files:
        text = js.read_text(encoding="utf-8")
        if not text.strip():
            raise StepFailure(1, f"empty JS file: {js.relative_to(REPO_ROOT)}")
        if node_bin is not None:
            proc = subprocess.run(
                [node_bin, "--check", str(js)],
                capture_output=True,
                text=True,
                check=False,
            )
            if proc.returncode != 0:
                raise StepFailure(
                    proc.returncode,
                    f"node --check failed for {js.relative_to(REPO_ROOT)}:\n{proc.stderr}",
                )

    css_files = sorted((REPO_ROOT / "assets").rglob("*.css"))
    for css in css_files:
        text = css.read_text(encoding="utf-8")
        if not text.strip():
            raise StepFailure(1, f"empty CSS file: {css.relative_to(REPO_ROOT)}")

    suffix = " (with node --check)" if node_bin is not None else ""
    print(
        f"OK: validated {len(js_files)} JS files{suffix} and {len(css_files)} CSS files",
        flush=True,
    )


async def run_ci() -> int:
    total_start = time.monotonic()
    for name, fn in (
        ("Validating CNAME and site.webmanifest", check_cname_and_manifest),
        ("Validating HTML pages and local links/anchors", check_html_and_links),
        ("Validating JS and CSS assets", check_assets),
    ):
        rc = await run_step(name, fn)
        if rc != 0:
            return rc

    total_elapsed = time.monotonic() - total_start
    print(f"manifold-site CI passed! ({total_elapsed:.2f}s)", flush=True)
    return 0


def main() -> int:
    os.chdir(REPO_ROOT)
    return asyncio.run(run_ci())


if __name__ == "__main__":
    raise SystemExit(main())
