import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ensureApiToken, loadApiToken, tokenMatches } from "@patrolworks/patrol";

const SYNTHETIC = "a".repeat(64);

function rig() {
  const home = mkdtempSync(join(tmpdir(), "patrol-api-token-"));
  const file = join(home, ".config/patrol/api-token");
  return {
    home,
    file,
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

test("ensure creates the token once with O_EXCL semantics, 0600, and converges after that", async () => {
  const r = rig();
  try {
    const first = await ensureApiToken(r.file);
    expect(first.kind).toBe("ok");
    if (first.kind !== "ok") return;
    expect(first.created).toBe(true);
    expect(first.token).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(r.file).mode & 0o777).toBe(0o600);
    const bytes = readFileSync(r.file, "utf8");

    const second = await ensureApiToken(r.file);
    expect(second).toEqual({ kind: "ok", token: first.token, created: false });
    expect(readFileSync(r.file, "utf8")).toBe(bytes);

    const loaded = await loadApiToken(r.file);
    expect(loaded).toEqual({ kind: "ok", token: first.token });
  } finally {
    r.cleanup();
  }
});

test("concurrent first ensures never observe a partial file across repeated rounds (audit #44)", async () => {
  // The old create (writeFile wx) exposed a created-but-empty window: a loser re-read it as malformed
  // (observed 7/8 by the reviewer). The atomic publish must converge on every round, with no temp leftovers.
  for (let round = 0; round < 25; round += 1) {
    const r = rig();
    try {
      const results = await Promise.all(Array.from({ length: 12 }, () => ensureApiToken(r.file)));
      const oks = results.filter((result) => result.kind === "ok");
      expect(oks.length).toBe(12);
      expect(new Set(oks.map((result) => (result.kind === "ok" ? result.token : ""))).size).toBe(1);
      expect(oks.filter((result) => result.kind === "ok" && result.created).length).toBe(1);
      expect(statSync(r.file).mode & 0o777).toBe(0o600);
      const dir = join(r.file, "..");
      expect(readdirSync(dir).filter((name) => name.startsWith(".api-token.create-"))).toEqual([]);
    } finally {
      r.cleanup();
    }
  }
}, 60_000);

test("concurrent first ensures converge on one token and one creation", async () => {
  const r = rig();
  try {
    const results = await Promise.all(Array.from({ length: 8 }, () => ensureApiToken(r.file)));
    const oks = results.filter((result) => result.kind === "ok");
    expect(oks.length).toBe(8);
    const tokens = new Set(oks.map((result) => (result.kind === "ok" ? result.token : "")));
    expect(tokens.size).toBe(1);
    expect(oks.filter((result) => result.kind === "ok" && result.created).length).toBe(1);
    expect(statSync(r.file).mode & 0o777).toBe(0o600);
  } finally {
    r.cleanup();
  }
});

test("a missing token is proven only against a real ancestor directory (A6, class 3)", async () => {
  const r = rig();
  try {
    expect(await loadApiToken(join(r.home, "no-dir/api-token"))).toEqual({ kind: "missing" });

    // Dangling symlink as the parent directory: failure, never "missing".
    mkdirSync(join(r.home, "real"));
    symlinkSync(join(r.home, "absent-target"), join(r.home, "dangling"));
    expect(await loadApiToken(join(r.home, "dangling/api-token"))).toEqual({ kind: "failure" });
    expect(await ensureApiToken(join(r.home, "dangling/api-token"))).toEqual({ kind: "failure" });

    // A regular file where a directory must be: failure.
    writeFileSync(join(r.home, "a-file"), "x");
    expect(await loadApiToken(join(r.home, "a-file/api-token"))).toEqual({ kind: "failure" });

    // The token path itself is a directory: failure.
    mkdirSync(join(r.home, ".config/patrol/api-token"), { recursive: true });
    expect(await loadApiToken(r.file)).toEqual({ kind: "failure" });
  } finally {
    r.cleanup();
  }
});

test("every malformed shape is a typed refusal and is never overwritten", async () => {
  const malformed = [
    "",
    "\n",
    "abc\n",
    `${"a".repeat(63)}\n`,
    `${"a".repeat(65)}\n`,
    `${"A".repeat(64)}\n`,
    `${SYNTHETIC}\n${SYNTHETIC}\n`,
    ` ${SYNTHETIC}\n`,
    `${SYNTHETIC} \n`,
    `${SYNTHETIC} `,
  ];
  for (const content of malformed) {
    const r = rig();
    try {
      mkdirSync(join(r.home, ".config/patrol"), { recursive: true });
      writeFileSync(r.file, content);
      chmodSync(r.file, 0o600);
      expect(await loadApiToken(r.file)).toEqual({ kind: "malformed" });
      expect(await ensureApiToken(r.file)).toEqual({ kind: "malformed" });
      expect(readFileSync(r.file, "utf8")).toBe(content);
    } finally {
      r.cleanup();
    }
  }
});

test("a CRLF-terminated valid token loads; a valid token without a newline loads", async () => {
  const r = rig();
  try {
    mkdirSync(join(r.home, ".config/patrol"), { recursive: true });
    writeFileSync(r.file, `${SYNTHETIC}\r\n`);
    expect(await loadApiToken(r.file)).toEqual({ kind: "ok", token: SYNTHETIC });
    writeFileSync(r.file, SYNTHETIC);
    expect(await loadApiToken(r.file)).toEqual({ kind: "ok", token: SYNTHETIC });
  } finally {
    r.cleanup();
  }
});

test("tokenMatches is a digest comparison: exact match only, any length refused", () => {
  expect(tokenMatches(SYNTHETIC, SYNTHETIC)).toBe(true);
  expect(tokenMatches("b".repeat(64), SYNTHETIC)).toBe(false);
  expect(tokenMatches("short", SYNTHETIC)).toBe(false);
  expect(tokenMatches("", SYNTHETIC)).toBe(false);
  expect(tokenMatches(SYNTHETIC, "")).toBe(false);
});

test("a temp write that fails after creating the file leaves no partial temp behind (audit #46)", async () => {
  // RLIMIT_FSIZE=0 with SIGXFSZ ignored makes the temp write fail after the create: the partial file
  // must be unlinked by the failure path, not left in the directory (the old early return skipped it).
  const r = rig();
  try {
    const probe = join(r.home, "probe.ts");
    const apiToken = resolve(import.meta.dir, "../../apps/patrol/src/api-token.ts");
    writeFileSync(
      probe,
      `import { ensureApiToken } from ${JSON.stringify(apiToken)};\nconst result = await ensureApiToken(${JSON.stringify(r.file)});\nconsole.log("kind=" + result.kind);\n`,
    );
    const done = Bun.spawnSync(
      ["bash", "-c", `trap "" XFSZ; ulimit -f 0; exec bun ${JSON.stringify(probe)}`],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(done.stdout.toString()).toContain("kind=failure");
    const dir = join(r.file, "..");
    expect(readdirSync(dir).filter((name) => name.startsWith(".api-token.create-"))).toEqual([]);
    expect(existsSync(r.file)).toBe(false);
  } finally {
    r.cleanup();
  }
});
