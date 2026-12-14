import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cardRow,
  eventsSince,
  F1_GATES,
  LocalWorktree,
  type LoopContext,
  loopContext,
  openStore,
  ReconcileLoop,
  submit,
} from "@patrolworks/orchestrator";
import { type Clock, type ProcessPort, RealProcessPort, recordOptIn } from "@patrolworks/platform";
import { FakeCi, FakeForge, StaticHarness } from "@patrolworks/testing";

const harness = join(import.meta.dir, "..", "support", "fake-harness.ts");
const FIXED_MS = 1_700_000_000_000;

const clock: Clock = {
  now: () => FIXED_MS,
  sleep: (ms) => Bun.sleep(ms),
};

const git = (cwd: string, args: readonly string[]): string => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: cwd },
  });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

function repo(): { dir: string; repo: string; base: string; root: string } {
  const dir = mkdtempSync(join(tmpdir(), "patrol-e2e-"));
  const path = join(dir, "repo");
  mkdirSync(path, { recursive: true });
  git(path, ["init", "-b", "main"]);
  git(path, ["config", "user.email", "test@example.test"]);
  git(path, ["config", "user.name", "test"]);
  writeFileSync(join(path, "a.txt"), "a\n");
  git(path, ["add", "a.txt"]);
  git(path, ["commit", "-m", "base"]);
  return {
    dir,
    repo: path,
    base: git(path, ["rev-parse", "HEAD"]),
    root: git(path, ["rev-list", "--max-parents=0", "HEAD"]),
  };
}

function world(ctx: ReturnType<typeof repo>, name: string, mode = "happy"): LoopContext {
  const home = join(ctx.dir, `home-${name}`);
  mkdirSync(home, { recursive: true });
  recordOptIn(home, ctx.repo, ctx.root);
  const store = openStore(join(ctx.dir, `patrol-${name}.db`), { nowMs: FIXED_MS });
  const runtime: ProcessPort = new RealProcessPort();
  const fakeHarness = new StaticHarness("fake", [process.execPath, harness], {
    PATROL_FAKE_MODE: mode,
  });
  return loopContext({
    store,
    runtime: new LocalWorktree({
      home,
      repo: ctx.repo,
      baseSha: ctx.base,
      harness: fakeHarness,
      clock,
      process: runtime,
      rootDir: join(ctx.dir, "worktrees"),
      stopBudgetMs: 500,
    }),
    forge: new FakeForge(),
    ci: new FakeCi(),
    clock,
    rules: { handoff: "automatic", max_review_attempts: 1 },
    repo: ctx.repo,
    profile: { name: "f1", sha256: "b".repeat(64) },
    rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
    harness: fakeHarness,
    home,
    owner: `e2e-${name}`,
    deadlineMs: 10_000,
    leaseTtlMs: 60_000,
    pollMs: 10,
    gatePolicy: F1_GATES,
  });
}

const brief = "# Brief\n\nRun one card end to end through the fake harness.\n";

async function runCard(
  ctx: ReturnType<typeof repo>,
  name: string,
  mode = "happy",
): Promise<LoopContext> {
  const loopCtx = world(ctx, name, mode);
  submit(loopCtx, "add-1", {
    kind: "add",
    cardId: "c1",
    repo: ctx.repo,
    title: "E2E",
    brief,
    baseSha: ctx.base,
  });
  submit(loopCtx, "start-1", { kind: "start", cardId: "c1" });
  const loop = new ReconcileLoop(loopCtx);
  await loop.runUntilIdle();
  return loopCtx;
}

test("a card runs brief to a branch, deterministically, with no orphan (F1 acceptance 1)", async () => {
  const ctx = repo();
  try {
    const first = await runCard(ctx, "a");
    const second = await runCard(ctx, "b");
    try {
      for (const loopCtx of [first, second]) {
        const card = cardRow(loopCtx.store.q, "c1");
        expect(card?.state).toBe("ready");
        expect(card?.stage).toBe("build-review");
        const forge = loopCtx.forge as FakeForge;
        expect(forge.published).toHaveLength(1);
        expect(forge.published[0]?.branch).toBe("patrol/c1/build");
        const sent = loopCtx.store.q.get<{ sent_at_ms: number | null }>(
          "select sent_at_ms from outbox where kind = 'branch.publish'",
        );
        expect(sent?.sent_at_ms).not.toBeNull();
      }
      const a = first.store.q.all<{ kind: string }>(
        "select kind from events where card_id = 'c1' order by seq",
      );
      const b = second.store.q.all<{ kind: string }>(
        "select kind from events where card_id = 'c1' order by seq",
      );
      expect(b).toEqual(a);
      const branches = first.forge as FakeForge;
      const other = second.forge as FakeForge;
      expect(other.published[0]?.head).toBe(branches.published[0]?.head);
      expect(eventsSince(first.store.q, 0).length).toBeGreaterThan(10);
    } finally {
      first.store.close();
      second.store.close();
    }
    const left = readdirSync(join(ctx.dir, "worktrees")).filter((entry) =>
      entry.startsWith("patrol-"),
    );
    expect(left).toEqual([]);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}, 120_000);

test("a missing required output is a typed failure, never an empty file (R2)", async () => {
  const ctx = repo();
  try {
    const loopCtx = await runCard(ctx, "missing", "missing-output");
    try {
      expect(cardRow(loopCtx.store.q, "c1")?.state).toBe("blocked");
      expect(cardRow(loopCtx.store.q, "c1")?.blocked_reason).toContain("missing outputs");
      const turn = loopCtx.store.q.get<{ result_status: string | null }>(
        "select result_status from turns where stage = 'spec'",
      );
      expect(turn?.result_status).toBe("failed");
    } finally {
      loopCtx.store.close();
    }
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}, 60_000);
