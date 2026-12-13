"""The inheritance-map gate (ADR 0001, rule A20).

Fails when a map row is malformed, when a source appears twice, or when a package or app directory exists
without a port or rewrite row (or a "New packages" row) naming it as its destination.
Usage: python3 -I scripts/ci/check-inheritance-map.py [repository root]
"""
import pathlib
import re
import sys

ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
ADR = ROOT / "docs/adr/0001-restart-and-inheritance-map.md"
INTERNAL = {"kernel", "orchestrator", "platform", "contract", "testing", "apps/patrol", "apps/shell", "content/personas"}
EXTENSIONS = {"omni", "tracepatrol", "contextpatrol"}
DECISIONS = {"port", "rewrite", "do not bring"}
ROW = re.compile(r"^\| `(?P<path>[^`:]+):(?P<start>\d+)-(?P<end>\d+)` \| (?P<decision>[^|]+?) \| (?P<dest>[^|]+?) \| (?P<phase>[^|]+?) \| (?P<note>[^|]+?) \|$")
PHASE = re.compile(r"^(F\d(, F\d)*|-)$")


def main() -> int:
    errors: list[str] = []
    text = ADR.read_text(encoding="utf-8")
    destinations: set[str] = set()
    seen: set[str] = set()
    section = ""
    rows = 0
    for number, line in enumerate(text.splitlines(), 1):
        if line.startswith("### "):
            section = line[4:].strip()
        if line.startswith("| `"):
            match = ROW.match(line)
            if match is None:
                errors.append(f"line {number}: malformed map row")
                continue
            rows += 1
            key = f"{section}:{match['path']}"
            if key in seen:
                errors.append(f"line {number}: {match['path']} appears twice in {section}")
            seen.add(key)
            decision, dest, phase = match["decision"], match["dest"], match["phase"]
            if int(match["start"]) < 1 or int(match["end"]) < int(match["start"]):
                errors.append(f"line {number}: bad line range")
            if decision not in DECISIONS:
                errors.append(f"line {number}: decision '{decision}' is not port, rewrite or do not bring")
            if not PHASE.match(phase):
                errors.append(f"line {number}: phase '{phase}' is not F<n>[, F<n>] or -")
            if decision in ("port", "rewrite"):
                if dest not in INTERNAL:
                    errors.append(f"line {number}: {decision} to '{dest}', which is not a package of this repository")
                destinations.add(dest)
            elif dest not in EXTENSIONS | {"-"}:
                errors.append(f"line {number}: 'do not bring' names '{dest}'; use an extension or -")
    new_section = text.split("## New packages", 1)
    if len(new_section) == 2:
        for line in new_section[1].split("\n## ", 1)[0].splitlines():
            cell = line.split("|")[1].strip() if line.startswith("| ") else ""
            if cell and cell not in ("package", "---"):
                if cell not in INTERNAL:
                    errors.append(f"New packages: '{cell}' is not a known package")
                destinations.add(cell)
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
