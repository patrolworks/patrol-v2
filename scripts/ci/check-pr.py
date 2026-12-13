"""The pull request names its head and follows the title convention (T13).

The "## Evidence" section must hold exactly one "- Head: <40 hex>" line, equal to the event's head SHA. A short SHA,
a second Head line, or a SHA elsewhere in free text does not count. Reads PR_TITLE, PR_BODY and PR_HEAD_SHA from
the environment.
Usage: python3 -I scripts/ci/check-pr.py
"""
from __future__ import annotations

import os
import re
import sys

TYPES = "feat|fix|docs|test|refactor|perf|build|ci|chore"
TITLE = re.compile(rf"^({TYPES})(\([a-z0-9][a-z0-9-]*\))?!?: \S.*$")
HEAD_LINE = re.compile(r"^- Head:(?P<value>.*)$")
SHA = re.compile(r"^[0-9a-f]{40}$")


def evidence_section(body: str) -> str | None:
    lines = body.replace("\r\n", "\n").split("\n")
    starts = [i for i, line in enumerate(lines) if line.strip() == "## Evidence"]
    if len(starts) != 1:
        return None
    section = []
    for line in lines[starts[0] + 1:]:
        if line.startswith("## "):
            break
        section.append(line)
    return "\n".join(section)


def main() -> int:
    title = os.environ.get("PR_TITLE", "")
    body = os.environ.get("PR_BODY", "")
    head = os.environ.get("PR_HEAD_SHA", "")
    errors = []
    if not TITLE.match(title):
        errors.append(f"the title does not follow 'type(scope): summary' with type one of {TYPES.replace('|', ', ')}")
    if not SHA.match(head):
        errors.append("the event carries no 40-character head SHA")
    section = evidence_section(body)
    if section is None:
        errors.append("the body must have exactly one '## Evidence' section")
    else:
        heads = [m["value"].strip() for m in map(HEAD_LINE.match, section.split("\n")) if m]
        if len(heads) != 1:
            errors.append(f"the Evidence section must have exactly one '- Head:' line, found {len(heads)}")
        elif not SHA.match(heads[0]):
            errors.append("the Head field must be the full 40-character SHA")
        elif SHA.match(head) and heads[0] != head:
            errors.append(f"the Head field names {heads[0][:12]}, but the head is {head[:12]}; update it after each push")
    for error in errors:
        print(f"pull request: {error}")
    print(f"pull request: {len(errors)} errors")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
