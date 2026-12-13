"""No machine paths in a public repository (T14, failure class 20).

Fails on user home paths and machine temporary directories in tracked text files, and counts the files read:
a scan that read zero files is a failure, not a pass.
Usage: python3 -I scripts/ci/check-machine-paths.py [repository root]
"""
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
    listed = subprocess.run(["git", "-C", str(ROOT), "ls-files"], capture_output=True, text=True, check=True).stdout
    files = [name for name in listed.splitlines() if name and name != SELF]
    errors, read = [], 0
    for name in files:
        try:
            text = (ROOT / name).read_text(encoding="utf-8")
        except (UnicodeDecodeError, FileNotFoundError):
            continue
        read += 1
        for number, line in enumerate(text.splitlines(), 1):
            for pattern in PATTERNS:
                if pattern.search(line):
                    errors.append(f"{name}:{number}: matches {pattern.pattern}")
    for error in errors:
        print(f"machine paths: {error}")
    print(f"machine paths: {read} files read, {len(errors)} findings")
    if read == 0:
        print("machine paths: no file was read; the scan proves nothing")
        return 1
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
