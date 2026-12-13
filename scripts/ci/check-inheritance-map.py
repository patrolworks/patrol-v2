"""The inheritance-map gate (ADR 0001, rule A20).

Every row of every table under "## The map" is validated; a row that does not parse is an error, never skipped.
Fails when a row is malformed, when a source appears twice in a section, when a port or rewrite row has no phase or
an external destination, or when a package or app directory exists without a port, rewrite or New packages row
naming it as its destination.
Usage: python3 -I scripts/ci/check-inheritance-map.py [repository root]
"""
from __future__ import annotations

import pathlib
import re
import sys

ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
ADR = ROOT / "docs/adr/0001-restart-and-inheritance-map.md"
INTERNAL = {"kernel", "orchestrator", "platform", "contract", "testing", "apps/patrol", "apps/shell", "content/personas"}
# Repository files outside the packages: documentation, workflows and templates, and root files (tooling, configs).
REPOSITORY = {"docs", ".github", "root"}
EXTENSIONS = {"omni", "tracepatrol", "contextpatrol"}
HEADER = ["source", "decision", "destination", "phase", "note"]
SOURCE = re.compile(r"^`(?P<path>[^`:\s]+):(?P<start>\d+)-(?P<end>\d+)`$")
PHASES = re.compile(r"^F\d(, F\d)*$")


def cells(line: str) -> list[str] | None:
    """The cells of a Markdown table row, or None when the line is not a well-formed row."""
    if not (line.startswith("|") and line.endswith("|")):
        return None
    return [cell.strip() for cell in line[1:-1].split("|")]


def check_row(where: str, row: list[str], errors: list[str]) -> tuple[str, str, str] | None:
    if len(row) != len(HEADER):
        errors.append(f"{where}: {len(row)} cells, expected {len(HEADER)}")
        return None
    source, decision, dest, phase, note = row
    match = SOURCE.match(source)
    if match is None:
        errors.append(f"{where}: source must be `path:start-end` in backticks")
        return None
    if int(match["start"]) < 1 or int(match["end"]) < int(match["start"]):
        errors.append(f"{where}: bad line range")
    if not note:
        errors.append(f"{where}: empty note")
    if decision in ("port", "rewrite"):
        if dest not in INTERNAL | REPOSITORY:
            errors.append(f"{where}: {decision} to '{dest}', which is not a package of this repository")
        if not PHASES.match(phase):
            errors.append(f"{where}: {decision} needs a phase F<n>[, F<n>], found '{phase}'")
    elif decision == "do not bring":
        if dest not in EXTENSIONS | {"-"}:
            errors.append(f"{where}: 'do not bring' names '{dest}'; use an extension or -")
        if not (phase == "-" or PHASES.match(phase)):
            errors.append(f"{where}: phase '{phase}' is not F<n>[, F<n>] or -")
    else:
        errors.append(f"{where}: decision '{decision}' is not port, rewrite or do not bring")
    return match["path"], decision, dest


def main() -> int:
    if not ADR.is_file():
        print(f"inheritance map: {ADR} is missing")
        return 1
    errors: list[str] = []
    destinations: set[str] = set()
    lines = ADR.read_text(encoding="utf-8").splitlines()
    rows = 0
    part = ""
    section = ""
    seen: set[tuple[str, str]] = set()
    expect_header = False
    for number, line in enumerate(lines, 1):
        where = f"line {number}"
        if line.startswith("## "):
            part, section = line[3:].strip(), ""
            continue
        if line.startswith("### "):
            section = line[4:].strip()
            expect_header = part == "The map"
            continue
        row = cells(line)
        if part == "New packages" and row is not None and row[0] not in ("package", "---"):
            if row[0] not in INTERNAL:
                errors.append(f"{where}: New packages names '{row[0]}', not a known package")
            destinations.add(row[0])
        if part != "The map" or section == "":
            continue
        if line.strip() == "" or not line.lstrip().startswith("|"):
            continue
        if row is None:
            errors.append(f"{where}: a table line that is not a row")
            continue
        if expect_header:
            if row != HEADER:
                errors.append(f"{where}: the table header must be {' | '.join(HEADER)}")
            expect_header = False
            continue
        if all(set(cell) <= {"-", ":"} and cell for cell in row):
            continue
        rows += 1
        checked = check_row(where, row, errors)
        if checked is None:
            continue
        path, decision, dest = checked
        if (section, path) in seen:
            errors.append(f"{where}: {path} appears twice in '{section}'")
        seen.add((section, path))
        if decision in ("port", "rewrite"):
            destinations.add(dest)
    if rows == 0:
        errors.append("the map has no rows")
    present: set[str] = set()
    for parent, prefix in (("packages", ""), ("apps", "apps/"), ("content", "content/")):
        directory = ROOT / parent
        if directory.is_dir():
            present.update(prefix + child.name for child in directory.iterdir() if child.is_dir())
    for package in sorted(present - destinations):
        errors.append(f"{package} exists but no port, rewrite or New packages row names it (ADR 0001)")
    for error in errors:
        print(f"inheritance map: {error}")
    print(f"inheritance map: {rows} rows, {len(present)} package directories, {len(errors)} errors")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
