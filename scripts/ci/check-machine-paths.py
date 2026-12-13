"""No machine paths in a public repository (T14, failure class 20).

Reads every tracked file (`git ls-files -z`, so no name is quoted or mangled), fails on user home paths and machine
temporary directories, and reports its coverage. A tracked file that cannot be read is a failure, never a skip; a
binary file is counted and listed. A scan that read zero text files fails.
Usage: python3 -I scripts/ci/check-machine-paths.py [repository root]
"""
from __future__ import annotations

import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ".")
PATTERNS = [
    re.compile(r"/Users/[A-Za-z0-9._-]+"),
    re.compile(r"/home/[A-Za-z0-9._-]+"),
    re.compile(r"[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+"),
    re.compile(r"/private/tmp/"),
    re.compile(r"/var/folders/"),
    re.compile(r"~/(Development|Backups|Desktop|Documents|Downloads)\b"),
    re.compile(r"~/\.local/share/patrol"),
]
SELF = "scripts/ci/check-machine-paths.py"


def main() -> int:
    listed = subprocess.run(["git", "-C", str(ROOT), "ls-files", "-z"], capture_output=True, check=True).stdout
    names = [raw.decode("utf-8", errors="strict") for raw in listed.split(b"\0") if raw]
    errors: list[str] = []
    read, binary = 0, []
    for name in names:
        if name == SELF:
            continue
        path = ROOT / name
        try:
            data = path.read_bytes()
        except OSError as error:
            errors.append(f"{name}: tracked but unreadable ({error.__class__.__name__})")
            continue
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            binary.append(name)
            continue
        read += 1
        for number, line in enumerate(text.splitlines(), 1):
            for pattern in PATTERNS:
                if pattern.search(line):
                    errors.append(f"{name}:{number}: matches {pattern.pattern}")
    for name in binary:
        print(f"machine paths: binary, not scanned: {name}")
    for error in errors:
        print(f"machine paths: {error}")
    print(f"machine paths: {len(names)} tracked, {read} read, {len(binary)} binary, {len(errors)} findings")
    if read == 0:
        print("machine paths: no text file was read; the scan proves nothing")
        return 1
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
