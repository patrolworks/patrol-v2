import { expect, test } from "bun:test";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  canonicalRepo,
  checkoutGitEnv,
  checkoutOf,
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

/** A checkout at `dir` with one commit, plus a subdirectory, for the checkout lookups. */
function checkout(dir: string): { root: string; sub: string } {
  const git = (at: string, args: readonly string[]): string => {
    const done = Bun.spawnSync(["git", "-C", at, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", HOME: dir },
    });
    if (done.exitCode !== 0) throw new Error(done.stderr.toString());
    return done.stdout.toString().trim();
  };
  mkdirSync(join(dir, "nested"), { recursive: true });
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "test@example.test"]);
  git(dir, ["config", "user.name", "test"]);
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(dir, ["add", "a.txt"]);
  git(dir, ["commit", "-m", "base"]);
  return { root: git(dir, ["rev-list", "--max-parents=0", "HEAD"]), sub: join(dir, "nested") };
}

test("a checkout is found from a subdirectory, and its own .gitconfig is never the global one", () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-checkout-"));
  const operator = mkdtempSync(join(tmpdir(), "patrol-operator-home-"));
  try {
    const { root, sub } = checkout(dir);
    // The top level, so a subdirectory is the same checkout and not "not opted in".
    expect(checkoutOf(sub, operator)).toEqual({ topLevel: realpathSync(dir), root });

    // A .gitconfig committed at the checkout root is the *global* config when HOME is the checkout: git refuses to
    // run at all. The lookup must use the operator's home and ignore the system config, so it still resolves.
    writeFileSync(join(dir, ".gitconfig"), "this is not a config line\n");
    const withHome = (home: string) =>
      Bun.spawnSync(["git", "-C", sub, "rev-parse", "--show-toplevel"], {
        stdout: "pipe",
        stderr: "pipe",
        env: { PATH: process.env.PATH ?? "", HOME: home, GIT_CONFIG_NOSYSTEM: "1" },
      });
    // The proof the case can fail: reading the checkout as the home makes git fatal.
    expect(withHome(dir).exitCode).not.toBe(0);
    expect(checkoutOf(sub, operator)).toEqual({ topLevel: realpathSync(dir), root });
    // The same lookup from the checkout root, which is the path a HOME would be set to.
    expect(checkoutOf(dir, operator)).toEqual({ topLevel: realpathSync(dir), root });

    // The operator's own global config is not read either, so a broken one cannot take the doctor down.
    writeFileSync(join(operator, ".gitconfig"), "this is not a config line\n");
    expect(checkoutOf(sub, operator)).toEqual({ topLevel: realpathSync(dir), root });

    // The declaration the two cases lean on: no global config, no system config, and the operator's home.
    expect(checkoutGitEnv(operator)).toMatchObject({
      HOME: operator,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
    });

    // A directory that is not a checkout is null, never a guess.
    expect(checkoutOf(operator, operator)).toBeNull();
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(operator, { recursive: true, force: true });
  }
});
