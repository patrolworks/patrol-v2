import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cardRow,
  F1_GATES,
  LocalWorktree,
  type LoopContext,
  loopContext,
  openStore,
  ReconcileLoop,
  submit,
} from "@patrolworks/orchestrator";
import { RealProcessPort, recordOptIn, systemClock } from "@patrolworks/platform";
import { FakeCi, FakeForge, StaticHarness } from "@patrolworks/testing";

const harness = join(import.meta.dir, "..", "support", "fake-harness.ts");
const daemon = join(import.meta.dir, "..", "support", "loop-daemon.ts");
const OWNER = "f1b2b-daemon";

const git = (cwd: string, args: readonly string[]): string => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: cwd },
  });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "patrol-kill-"));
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
  recordOptIn(home, repo, git(repo, ["rev-list", "--max-parents=0", "HEAD"]));
  return { dir, repo, base: git(repo, ["rev-parse", "HEAD"]), home, store: join(dir, "patrol.db") };
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  const stat = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)], {
    stdout: "pipe",
    stderr: "pipe",
  })
    .stdout.toString()
    .trim();
  return stat !== "" && !stat.startsWith("Z");
};

function loopAt(r: ReturnType<typeof rig>, mode: string): LoopContext {
  const store = openStore(r.store, { nowMs: Date.now() });
  const fake = new StaticHarness("fake", [process.execPath, harness], { PATROL_FAKE_MODE: mode });
  return loopContext({
    store,
    runtime: new LocalWorktree({
      home: r.home,
      repo: r.repo,
      baseSha: r.base,
      harness: fake,
      clock: systemClock,
      process: new RealProcessPort(),
      rootDir: join(r.dir, "worktrees"),
      stopBudgetMs: 500,
    }),
    forge: new FakeForge(),
    ci: new FakeCi(),
    clock: systemClock,
    rules: { handoff: "automatic", max_review_attempts: 1 },
    repo: r.repo,
    profile: { name: "f1", sha256: "b".repeat(64) },
    rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
    harness: fake,
    home: r.home,
    owner: OWNER,
    deadlineMs: 60_000,
    leaseTtlMs: 300_000,
    pollMs: 10,
    gatePolicy: F1_GATES,
  });
}

test("a daemon killed mid-turn resumes by dispatch key once and recovers the old group (T11)", async () => {
  const r = rig();
  let child: ReturnType<typeof Bun.spawn> | undefined;
  try {
    const setup = loopAt(r, "happy");
    submit(setup, "add", {
      kind: "add",
      cardId: "c1",
      repo: r.repo,
      title: "Kill resume",
      brief: "# Brief\n\nResume the card after a daemon kill.\n",
      baseSha: r.base,
    });
    submit(setup, "start", { kind: "start", cardId: "c1" });
    setup.store.close();

    const config = join(r.dir, "daemon.json");
    writeFileSync(
      config,
      JSON.stringify({
        store: r.store,
        repo: r.repo,
        base: r.base,
        home: r.home,
        owner: OWNER,
        deadlineMs: 60_000,
        leaseTtlMs: 300_000,
        workRoot: join(r.dir, "worktrees"),
        harness: { argv: [process.execPath, harness], env: { PATROL_FAKE_MODE: "slow" } },
      }),
    );
    child = Bun.spawn([process.execPath, daemon, config], { stdout: "ignore", stderr: "ignore" });
    const reader = openStore(r.store, { readonly: true });
    let pid: number | null = null;
    const deadline = performance.now() + 20_000;
    for (;;) {
      const turn = reader.q.get<{ pid: number | null; state: string }>(
        "select pid, state from turns where stage = 'spec'",
      );
      if (turn?.state === "running" && typeof turn.pid === "number") {
        pid = turn.pid;
        break;
      }
      if (performance.now() > deadline) throw new Error("the daemon did not dispatch the turn");
      await Bun.sleep(20);
    }
    reader.close();
    expect(pid).not.toBeNull();
    if (pid === null) return;
    child.kill("SIGKILL");
    await child.exited;
    child = undefined;

    const resumed = loopAt(r, "happy");
    try {
      await new ReconcileLoop(resumed).runUntilIdle();
      expect(cardRow(resumed.store.q, "c1")?.state).toBe("ready");
      const turns = resumed.store.q.all<{ dispatch_key: string; state: string }>(
        "select dispatch_key, state from turns where stage = 'spec'",
      );
      expect(turns).toHaveLength(1);
      expect(turns[0]?.state).toBe("accepted");
      const deadBy = performance.now() + 5_000;
      while (alive(pid) && performance.now() < deadBy) await Bun.sleep(50);
      expect(alive(pid)).toBe(false);
      const forge = resumed.forge as FakeForge;
      expect(forge.published).toHaveLength(1);
      expect(existsSync(join(r.dir, "worktrees", "patrol-c1-spec-1-0"))).toBe(false);
      expect(existsSync(join(r.dir, "worktrees", "patrol-c1-spec-1-0.record.json"))).toBe(false);
    } finally {
      resumed.store.close();
    }
  } finally {
    child?.kill("SIGKILL");
    rmSync(r.dir, { recursive: true, force: true });
  }
}, 120_000);
