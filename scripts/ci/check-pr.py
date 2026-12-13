"""The pull request names its head and follows the title convention (T13).

Reads PR_TITLE, PR_BODY and PR_HEAD_SHA from the environment; values are never echoed back.
Usage: python3 -I scripts/ci/check-pr.py
"""
import os
import re
import sys

TYPES = "feat|fix|docs|test|refactor|perf|build|ci|chore"
TITLE = re.compile(rf"^({TYPES})(\([a-z0-9][a-z0-9-]*\))?!?: \S.*$")


def main() -> int:
    title = os.environ.get("PR_TITLE", "")
    body = os.environ.get("PR_BODY", "")
    head = os.environ.get("PR_HEAD_SHA", "")
    errors = []
    if not TITLE.match(title):
        errors.append(f"the title does not follow 'type(scope): summary' with type one of {TYPES.replace('|', ', ')}")
    if not re.fullmatch(r"[0-9a-f]{40}", head):
        errors.append("the head SHA is missing from the event")
    else:
        evidence = body.split("## Evidence", 1)
        named = re.findall(r"\b[0-9a-f]{7,40}\b", evidence[1].split("\n## ", 1)[0]) if len(evidence) == 2 else []
        heads = [sha for sha in named if head.startswith(sha)]
        if len(evidence) != 2:
            errors.append("the body has no '## Evidence' section")
        elif not heads:
            errors.append(f"the Evidence section does not name the head {head[:12]}; update the body after each push")
    for error in errors:
        print(f"pull request: {error}")
    print(f"pull request: {len(errors)} errors")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
