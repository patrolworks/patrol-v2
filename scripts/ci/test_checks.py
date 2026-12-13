"""Negative proofs for the CI checks (T1): each case asserts the exit code AND the expected diagnostic.

A check that exits non-zero for the wrong reason does not pass its case.
Usage: python3 -I scripts/ci/test_checks.py
"""
from __future__ import annotations

import os
import pathlib
import shutil
import subprocess
import sys
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent
ADR = REPO / "docs/adr/0001-restart-and-inheritance-map.md"
HEAD = "0123456789abcdef0123456789abcdef01234567"
OTHER = "fedcba9876543210fedcba9876543210fedcba98"
failures: list[str] = []


def run(script: str, args: list[str], env: dict[str, str] | None = None) -> tuple[int, str]:
    result = subprocess.run(
        [sys.executable, "-I", str(HERE / script), *args],
        capture_output=True, text=True, env={**os.environ, **(env or {})},
    )
    return result.returncode, result.stdout + result.stderr


def case(name: str, script: str, args: list[str], code: int, expect: str, env: dict[str, str] | None = None) -> None:
    got, output = run(script, args, env)
    if got != code or expect not in output:
        failures.append(f"{name}: expected exit {code} with '{expect}', got exit {got}:\n{output}")
    else:
        print(f"ok   {name}")


def map_root(tmp: pathlib.Path, edit=None, package: str | None = None) -> str:
    root = tmp / f"map{len(list(tmp.iterdir()))}"
    (root / "docs/adr").mkdir(parents=True)
    text = ADR.read_text(encoding="utf-8")
    if edit is not None:
        text = edit(text)
    (root / "docs/adr" / ADR.name).write_text(text, encoding="utf-8")
    if package is not None:
        (root / package).mkdir(parents=True)
    return str(root)


def first_row(text: str) -> str:
    return next(line for line in text.splitlines() if line.startswith("| `"))


def git_repo(tmp: pathlib.Path, files: dict[str, bytes], delete: tuple[str, ...] = ()) -> str:
    root = tmp / f"repo{len(list(tmp.iterdir()))}"
    root.mkdir()
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    for name, data in files.items():
        (root / name).parent.mkdir(parents=True, exist_ok=True)
        (root / name).write_bytes(data)
    subprocess.run(["git", "-C", str(root), "add", "-A"], check=True)
    for name in delete:
        (root / name).unlink()
    return str(root)


def pr_env(title: str, body: str, head: str = HEAD) -> dict[str, str]:
    return {"PR_TITLE": title, "PR_BODY": body, "PR_HEAD_SHA": head}


def main() -> int:
    tmp = pathlib.Path(tempfile.mkdtemp())
    try:
        m = "check-inheritance-map.py"
        case("map: the real map passes", m, [map_root(tmp)], 0, "0 errors")
        case("map: an unmapped package fails", m, [map_root(tmp, package="packages/unmapped")], 1,
             "unmapped exists but no port, rewrite or New packages row names it")
        case("map: a row without backticks fails", m,
             [map_root(tmp, lambda t: t.replace(first_row(t), first_row(t).replace("`", ""), 1))], 1,
             "source must be `path:start-end` in backticks")
        case("map: a row with a missing cell fails", m,
             [map_root(tmp, lambda t: t.replace(first_row(t), first_row(t).rsplit(" |", 2)[0] + " |", 1))], 1,
             "cells, expected 5")
        case("map: a port without a phase fails", m,
             [map_root(tmp, lambda t: t.replace(" | port | platform | F0 | ", " | port | platform | - | ", 1))], 1,
             "port needs a phase")
        case("map: a duplicated source fails", m,
             [map_root(tmp, lambda t: t.replace(first_row(t), first_row(t) + "\n" + first_row(t), 1))], 1,
             "appears twice")
        case("map: a rewrite to an invented destination fails", m,
             [map_root(tmp, lambda t: t.replace(" | rewrite | docs | F0 | ", " | rewrite | wiki | F0 | ", 1))], 1,
             "rewrite to 'wiki', which is not a package of this repository")
        case("map: a port to an extension fails", m,
             [map_root(tmp, lambda t: t.replace(" | port | platform | F0 | ", " | port | omni | F0 | ", 1))], 1,
             "which is not a package of this repository")

        p = "check-machine-paths.py"
        marker = b"see /" + b"Users/someone/project\n"  # split so this file does not match itself
        case("paths: a clean repository passes", p, [git_repo(tmp, {"a.md": b"clean\n"})], 0, "0 findings")
        case("paths: a home path fails", p, [git_repo(tmp, {"a.md": marker})], 1, "a.md:1: matches /Users/")
        case("paths: a home path in a UTF-8 file name fails", p,
             [git_repo(tmp, {"a.md": b"clean\n", "notas-ç.md": marker})], 1, "notas-ç.md:1: matches /Users/")
        case("paths: a tracked file that cannot be read fails", p,
             [git_repo(tmp, {"a.md": b"clean\n", "gone.md": b"x\n"}, delete=("gone.md",))], 1,
             "gone.md: tracked but unreadable")
        case("paths: zero text files fails", p, [git_repo(tmp, {"a.bin": b"\xff\xfe\x00"})], 1,
             "no text file was read")

        c = "check-pr.py"
        good = f"## Evidence\n\n- Head: {HEAD}\n- CI run: x\n"
        case("pr: the right full head passes", c, [], 0, "0 errors", pr_env("docs: x", good))
        case("pr: a wrong full head with the right short prefix elsewhere fails", c, [], 1,
             f"the Head field names {OTHER[:12]}",
             pr_env("docs: x", f"## Evidence\n\n- Head: {OTHER}\n- CI run: built {HEAD[:12]}\n"))
        case("pr: a short head fails", c, [], 1, "full 40-character SHA",
             pr_env("docs: x", f"## Evidence\n\n- Head: {HEAD[:12]}\n"))
        case("pr: two Head lines fail", c, [], 1, "exactly one '- Head:' line, found 2",
             pr_env("docs: x", f"## Evidence\n\n- Head: {HEAD}\n- Head: {OTHER}\n"))
        case("pr: a missing Evidence section fails", c, [], 1, "exactly one '## Evidence' section",
             pr_env("docs: x", f"- Head: {HEAD}\n"))
        case("pr: a bad title fails", c, [], 1, "the title does not follow", pr_env("update docs", good))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    for failure in failures:
        print(f"FAIL {failure}")
    print(f"negative proofs: {len(failures)} failures")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
