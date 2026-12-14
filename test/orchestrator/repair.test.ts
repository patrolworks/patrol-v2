import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cardRow,
  F1_GATES,
  LocalWorktree,
  loopContext,
  openStore,
  ReconcileLoop,
  submit,
} from "@patrolworks/orchestrator";
import { RealProcessPort, recordOptIn, systemClock } from "@patrolworks/platform";
import { FakeCi, FakeForge, StaticHarness } from "@patrolworks/testing";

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

function rig(maxRepairs: number) {
  const dir = mkdtempSync(join(tmpdir(), "patrol-repair-"));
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
  const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
  const fake = new StaticHarness("fake", [process.execPath, harness], {
    PATROL_FAKE_MODE: "repair",
  });
  const ctx = loopContext({
    store,
    runtime: new LocalWorktree({
      home,
      repo,
      baseSha: git(repo, ["rev-parse", "HEAD"]),
      harness: fake,
      clock: systemClock,
      process: new RealProcessPort(),
      rootDir: join(dir, "worktrees"),
      stopBudgetMs: 500,
    }),
    forge: new FakeForge(),
    ci: new FakeCi(),
    clock: systemClock,
    rules: { handoff: "automatic", max_review_attempts: 1, maxRepairs },
    repo,
    profile: { name: "f1", sha256: "b".repeat(64) },
    rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
    harness: fake,
    home,
    owner: `repair-${maxRepairs}`,
    deadlineMs: 10_000,
    leaseTtlMs: 60_000,
    pollMs: 10,
    gatePolicy: F1_GATES,
  });
  submit(ctx, "add", {
    kind: "add",
    cardId: "c1",
    repo,
    title: "Repair",
    brief: "# Brief\n\nRepair a refused result.\n",
    baseSha: git(repo, ["rev-parse", "HEAD"]),
  });
  submit(ctx, "start", { kind: "start", cardId: "c1" });
  return { dir, store, ctx, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

test("one kernel refusal gets one repair turn and the card advances", async () => {
  const r = rig(1);
  try {
    await new ReconcileLoop(r.ctx).runUntilIdle();
    expect(cardRow(r.store.q, "c1")?.state).toBe("ready");
  } finally {
    r.store.close();
    r.cleanup();
  }
}, 120_000);

test("maxRepairs 0 blocks the card with the validator's message, never a second turn", async () => {
  const r = rig(0);
  try {
    await new ReconcileLoop(r.ctx).runUntilIdle();
    expect(cardRow(r.store.q, "c1")?.state).toBe("blocked");
    expect(cardRow(r.store.q, "c1")?.blocked_reason).toContain("outputs must be exactly");
  } finally {
    r.store.close();
    r.cleanup();
  }
}, 120_000);
