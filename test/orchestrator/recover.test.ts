import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorktree, RuntimeRefusal } from "@patrolworks/orchestrator";
import { RealProcessPort, recordOptIn, systemClock } from "@patrolworks/platform";
import { StaticHarness } from "@patrolworks/testing";

const harness = join(import.meta.dir, "..", "support", "fake-harness.ts");

const git = (cwd: string, args: readonly string[]): string => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: cwd },
  });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

function rig(): {
  dir: string;
  repo: string;
  base: string;
  root: string;
  home: string;
  rootDir: string;
  cleanup: () => void;
} {
  const dir = mkdtempSync(join(tmpdir(), "patrol-recover-"));
  const repo = join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.test"]);
  git(repo, ["config", "user.name", "test"]);
  writeFileSync(join(repo, "a.txt"), "a\n");
  git(repo, ["add", "a.txt"]);
  git(repo, ["commit", "-m", "base"]);
  const home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  const root = git(repo, ["rev-list", "--max-parents=0", "HEAD"]);
  recordOptIn(home, repo, root);
  return {
    dir,
    repo,
    base: git(repo, ["rev-parse", "HEAD"]),
    root,
    home,
    rootDir: join(dir, "worktrees"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const runtime = (r: ReturnType<typeof rig>, mode: string): LocalWorktree =>
  new LocalWorktree({
    home: r.home,
    repo: r.repo,
    baseSha: r.base,
    harness: new StaticHarness("fake", [process.execPath, harness], { PATROL_FAKE_MODE: mode }),
    clock: systemClock,
    process: new RealProcessPort(),
    rootDir: r.rootDir,
    stopBudgetMs: 500,
  });

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test("recover stops a live group by its recorded identity, reads no result and removes the sandbox", async () => {
  const r = rig();
  try {
    const real = runtime(r, "slow");
    await real.create({ name: "s1", repo: r.repo, baseSha: r.base });
    await real.startTurn(
      "s1",
      "t1",
      { argv: [process.execPath, harness], env: { PATROL_FAKE_MODE: "slow" } },
      5_000,
    );
    const identity = real.turnIdentity("s1", "t1");
    expect(identity).not.toBeNull();
    if (identity === null) return;
    const recovered = await real.recover("s1");
    expect(recovered.result).toBeNull();
    await Bun.sleep(100);
    expect(alive(identity.pid)).toBe(false);
    expect(existsSync(join(r.rootDir, "s1"))).toBe(false);
    expect(existsSync(join(r.rootDir, "s1.home"))).toBe(false);
    expect(existsSync(join(r.rootDir, "s1.record.json"))).toBe(false);
  } finally {
    r.cleanup();
  }
}, 60_000);

test("a record without an identity is a typed refusal with no signal (C1)", async () => {
  const r = rig();
  try {
    const real = runtime(r, "slow");
    await real.create({ name: "s1", repo: r.repo, baseSha: r.base });
    const path = join(r.rootDir, "s1.record.json");
    const record = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    writeFileSync(path, JSON.stringify({ ...record, pid: null, identity: null }), { mode: 0o600 });
    chmodSync(path, 0o600);
    await expect(real.recover("s1")).rejects.toBeInstanceOf(RuntimeRefusal);
    expect(existsSync(join(r.rootDir, "s1"))).toBe(true);
  } finally {
    r.cleanup();
  }
}, 30_000);

test("a record whose identity does not match the process is a typed refusal, and the group is not signalled (A11)", async () => {
  const r = rig();
  try {
    const real = runtime(r, "slow");
    await real.create({ name: "s1", repo: r.repo, baseSha: r.base });
    await real.startTurn(
      "s1",
      "t1",
      { argv: [process.execPath, harness], env: { PATROL_FAKE_MODE: "slow" } },
      5_000,
    );
    const identity = real.turnIdentity("s1", "t1");
    if (identity === null) throw new Error("no identity");
    const path = join(r.rootDir, "s1.record.json");
    const record = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    writeFileSync(path, JSON.stringify({ ...record, identity: "not-the-recorded-start" }), {
      mode: 0o600,
    });
    chmodSync(path, 0o600);
    await expect(real.recover("s1")).rejects.toMatchObject({ code: "group" });
    expect(alive(identity.pid)).toBe(true);
    try {
      process.kill(-identity.pid, "SIGKILL");
    } catch {
      // The harness may have exited on its own.
    }
  } finally {
    r.cleanup();
  }
}, 30_000);

test("a record that is not 0600 is refused, never read", async () => {
  const r = rig();
  try {
    const real = runtime(r, "slow");
    await real.create({ name: "s1", repo: r.repo, baseSha: r.base });
    chmodSync(join(r.rootDir, "s1.record.json"), 0o644);
    await expect(real.recover("s1")).rejects.toMatchObject({ code: "group" });
  } finally {
    r.cleanup();
  }
}, 30_000);

test("a record whose leader exited with a surviving child is unproven and is never signalled (R2)", async () => {
  const r = rig();
  try {
    const real = runtime(r, "slow");
    await real.create({ name: "s1", repo: r.repo, baseSha: r.base });
    await real.startTurn(
      "s1",
      "t1",
      { argv: ["sh", "-c", `sh -c 'trap "" TERM; sleep 60' & exit 0`], env: {} },
      5_000,
    );
    const identity = real.turnIdentity("s1", "t1");
    if (identity === null) throw new Error("no identity");
    const until = performance.now() + 10_000;
    while ((await real.turnState("s1", "t1")).state !== "exited") {
      if (performance.now() > until) throw new Error("the leader did not exit");
      await Bun.sleep(10);
    }
    await expect(real.recover("s1")).rejects.toMatchObject({ code: "group" });
    const members = Bun.spawnSync(["ps", "-g", String(identity.pid), "-o", "pid=,stat="], {
      stdout: "pipe",
      stderr: "pipe",
    })
      .stdout.toString()
      .split("\n")
      .filter((line) => line.trim() !== "");
    expect(members.length).toBeGreaterThan(0);
    process.kill(-identity.pid, "SIGKILL");
  } finally {
    r.cleanup();
  }
}, 60_000);

test("a record whose group is already gone recovers cleanly and removes the sandbox", async () => {
  const r = rig();
  try {
    const real = runtime(r, "slow");
    await real.create({ name: "s1", repo: r.repo, baseSha: r.base });
    await real.startTurn("s1", "t1", { argv: ["sh", "-c", "sleep 0.2"], env: {} }, 5_000);
    const until = performance.now() + 10_000;
    while ((await real.turnState("s1", "t1")).state !== "exited") {
      if (performance.now() > until) throw new Error("the leader did not exit");
      await Bun.sleep(10);
    }
    expect(await real.recover("s1")).toEqual({ result: null });
    expect(existsSync(join(r.rootDir, "s1"))).toBe(false);
    expect(existsSync(join(r.rootDir, "s1.record.json"))).toBe(false);
  } finally {
    r.cleanup();
  }
}, 60_000);
