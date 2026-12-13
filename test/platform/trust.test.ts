import { expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalRepo,
  optInFor,
  readTrust,
  recordOptIn,
  trustPath,
  writeTrust,
} from "@patrolworks/platform";

const root = "a".repeat(40);
const other = "b".repeat(40);

function pair() {
  const home = mkdtempSync(join(tmpdir(), "patrol-trust-home-"));
  const repo = mkdtempSync(join(tmpdir(), "patrol-trust-repo-"));
  return {
    home,
    repo,
    cleanup: () => {
      rmSync(home, { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
    },
  };
}

test("a recorded opt-in is canonical, 0600 under a 0700 parent, and matched by path and root", async () => {
  const { home, repo, cleanup } = pair();
  try {
    recordOptIn(home, repo, root);
    const path = trustPath(home);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(statSync(join(home, ".config/patrol")).mode & 0o777).toBe(0o700);
    const read = await readTrust(home);
    expect(read.kind).toBe("ok");
    if (read.kind !== "ok") return;
    expect(read.records).toEqual([{ path: canonicalRepo(repo), root }]);
    expect(optInFor(read.records, repo, root)?.root).toBe(root);
    expect(optInFor(read.records, repo, other)).toBeNull();
  } finally {
    cleanup();
  }
});

test("absence is confirmed only through a real ancestor", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-trust-absent-"));
  try {
    expect(await readTrust(home)).toEqual({ kind: "absent" });
    mkdirSync(join(home, ".config/patrol"), { recursive: true });
    symlinkSync(join(home, "missing"), trustPath(home));
    expect((await readTrust(home)).kind).toBe("invalid");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a malformed, open, extended or relative file is invalid", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-trust-bad-"));
  const path = trustPath(home);
  try {
    mkdirSync(join(home, ".config/patrol"), { recursive: true });
    writeFileSync(path, "{", { mode: 0o600 });
    expect((await readTrust(home)).kind).toBe("invalid");
    writeFileSync(path, JSON.stringify({ version: 1, records: [], extra: true }), { mode: 0o600 });
    expect((await readTrust(home)).kind).toBe("invalid");
    writeFileSync(path, JSON.stringify({ version: 1, records: [{ path: "relative", root }] }), {
      mode: 0o600,
    });
    expect((await readTrust(home)).kind).toBe("invalid");
    writeTrust(home, []);
    chmodSync(path, 0o644);
    expect((await readTrust(home)).kind).toBe("invalid");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
