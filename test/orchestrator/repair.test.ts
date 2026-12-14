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
import { FakeCi, FakeClock, FakeForge, FakeTurnRuntime, StaticHarness } from "@patrolworks/testing";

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

function rig(maxRepairs: number, mode = "repair", reviewAttempts = 1) {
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
  mkdirSync(join(dir, "fake-state"), { recursive: true });
  recordOptIn(home, repo, git(repo, ["rev-list", "--max-parents=0", "HEAD"]));
  const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
  const fake = new StaticHarness("fake", [process.execPath, harness], {
    PATROL_FAKE_MODE: mode,
    PATROL_FAKE_STATE: join(dir, "fake-state"),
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
    rules: { handoff: "automatic", max_review_attempts: reviewAttempts, maxRepairs },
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

test("a gate refusal is repaired like a parser refusal: one turn, the card advances (#71 gate seam)", async () => {
  // The first spec parses but carries no `## Problem`; the gate refuses it. The repair must be the gate's message.
  const r = rig(1, "repair-gate");
  try {
    await new ReconcileLoop(r.ctx).runUntilIdle();
    expect(cardRow(r.store.q, "c1")?.state).toBe("ready");
  } finally {
    r.store.close();
    r.cleanup();
  }
}, 120_000);

test("maxRepairs 0 blocks the card with the gate's message, never a second turn", async () => {
  const r = rig(0, "repair-gate");
  try {
    await new ReconcileLoop(r.ctx).runUntilIdle();
    expect(cardRow(r.store.q, "c1")?.state).toBe("blocked");
    expect(cardRow(r.store.q, "c1")?.blocked_reason).toContain(
      "required_sections: missing: Problem",
    );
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

class HangingRuntime extends FakeTurnRuntime {
  starts = 0;

  override async startTurn(...args: Parameters<FakeTurnRuntime["startTurn"]>): Promise<void> {
    this.starts += 1;
    await super.startTurn(...args);
  }
}

test("a lost lease starts zero repair turns (A19/A12)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-repair-lease-"));
  try {
    const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
    const clock = new FakeClock();
    const runtime = new HangingRuntime();
    const ctx = loopContext({
      store,
      runtime,
      forge: new FakeForge(),
      ci: new FakeCi(),
      clock,
      rules: { handoff: "automatic", max_review_attempts: 1, maxRepairs: 1 },
      repo: "/repo",
      profile: { name: "f1", sha256: "b".repeat(64) },
      rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
      harness: new StaticHarness("fake", ["true"]),
      home: dir,
      owner: "lease-owner",
      leaseTtlMs: 300_000,
      deadlineMs: 60_000,
      pollMs: 5,
      gatePolicy: F1_GATES,
    });
    submit(ctx, "add", {
      kind: "add",
      cardId: "c1",
      repo: "/repo",
      title: "Lease",
      brief: "# Brief\n\nLease loss.\n",
      baseSha: "a".repeat(40),
    });
    submit(ctx, "start", { kind: "start", cardId: "c1" });
    const running = new ReconcileLoop(ctx).tick();
    const until = performance.now() + 2_000;
    for (;;) {
      const row = store.q.get<{ lease_owner: string | null }>(
        "select lease_owner from rounds where id = 'c1:spec:1'",
      );
      if (row?.lease_owner === "lease-owner") break;
      if (performance.now() > until) throw new Error("the loop did not claim the round");
      await Bun.sleep(5);
    }
    store.q.run("update rounds set lease_owner = 'other' where id = 'c1:spec:1'");
    clock.advance(120_000);
    await expect(running).rejects.toMatchObject({ code: "lease" });
    expect(runtime.starts).toBe(1);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);

test("a rejected review gets its rework when the root allows two attempts (#I2 demo finding)", async () => {
  const r = rig(1, "reject-once", 2);
  try {
    await new ReconcileLoop(r.ctx).runUntilIdle();
    expect(cardRow(r.store.q, "c1")?.state).toBe("ready");
  } finally {
    r.store.close();
    r.cleanup();
  }
}, 120_000);

test("with one review attempt the same rejection blocks the card, as the kernel decides", async () => {
  const r = rig(1, "reject-once", 1);
  try {
    const store = r.store;
    await new ReconcileLoop(r.ctx).runUntilIdle();
    expect(cardRow(store.q, "c1")?.state).toBe("blocked");
    expect(cardRow(store.q, "c1")?.blocked_reason).toContain("review limit reached");
  } finally {
    r.store.close();
    r.cleanup();
  }
}, 120_000);
