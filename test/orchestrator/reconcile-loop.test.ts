import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cardRow,
  dispatchKey,
  gateFailure,
  insertCard,
  type LoopContext,
  loopContext,
  openStore,
  outcomeOf,
  ReconcileLoop,
  submit,
} from "@patrolworks/orchestrator";
import { systemClock } from "@patrolworks/platform";
import { FakeCi, FakeForge, FakeTurnRuntime, StaticHarness } from "@patrolworks/testing";

const base = "a".repeat(40);

function context(
  store: ReturnType<typeof openStore>,
  name: string,
  runtime: FakeTurnRuntime = new FakeTurnRuntime(),
): LoopContext {
  const dir = mkdtempSync(join(tmpdir(), `patrol-loop-${name}-`));
  return loopContext({
    store,
    runtime,
    forge: new FakeForge(),
    ci: new FakeCi(),
    clock: systemClock,
    rules: { handoff: "automatic", max_review_attempts: 1 },
    repo: "/repo",
    profile: { name: "f1", sha256: "b".repeat(64) },
    rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
    harness: new StaticHarness("fake", ["true"]),
    home: dir,
    owner: `loop-${name}`,
    leaseTtlMs: 300_000,
  });
}

test("a running card with no live turn is uncertain and is never re-run (C4)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-loop-uncertain-"));
  try {
    const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
    try {
      const ctx = context(store, "u");
      store.tx(() => {
        insertCard(store.q, {
          id: "c1",
          repo: "/repo",
          title: "T",
          brief: "brief",
          base_sha: base,
          state: "running",
          stage: "spec",
          created_at_ms: 1,
        });
        store.q.run(
          "insert into rounds (id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms) values ('r1', 'c1', 'running', null, null, 1, 'spec', 'A', 0, 1)",
        );
        store.q.run(
          "insert into turns (id, round_id, dispatch_key, state, result_json, created_at_ms, stage, candidate, infra_retry, sandbox) values ('k1', 'r1', 'c1:spec:1:0:A', 'running', null, 1, 'spec', 'A', 0, 'patrol-c1-spec-1-0')",
        );
      });
      const loop = new ReconcileLoop(ctx);
      const tick = await loop.tick();
      expect(tick.acted).toBe(true);
      expect(cardRow(store.q, "c1")?.state).toBe("blocked");
      expect(store.q.get<{ state: string }>("select state from turns where id = 'k1'")).toEqual({
        state: "uncertain",
      });
      expect(store.q.get<{ n: number }>("select count(*) as n from turns")).toEqual({ n: 1 });
      expect((await loop.tick()).acted).toBe(false);
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a running card live under another owner's lease is untouched (R1)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-loop-running-lease-"));
  try {
    const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
    try {
      const ctx = context(store, "r");
      store.tx(() => {
        insertCard(store.q, {
          id: "c1",
          repo: "/repo",
          title: "T",
          brief: "brief",
          base_sha: base,
          state: "running",
          stage: "spec",
          created_at_ms: 1,
        });
        store.q.run(
          "insert into rounds (id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms) values ('c1:spec:1', 'c1', 'running', 'other', 9999999999999, 1, 'spec', 'A', 0, 1)",
        );
        store.q.run(
          "insert into turns (id, round_id, dispatch_key, state, result_json, created_at_ms, stage, candidate, infra_retry, sandbox) values ('k1', 'c1:spec:1', 'c1:spec:1:0:A', 'running', null, 1, 'spec', 'A', 0, 'patrol-c1-spec-1-0')",
        );
      });
      const tick = await new ReconcileLoop(ctx).tick();
      expect(tick.acted).toBe(false);
      expect(cardRow(store.q, "c1")?.state).toBe("running");
      expect(store.q.get<{ state: string }>("select state from turns where id = 'k1'")).toEqual({
        state: "running",
      });
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a second loop waits behind the first loop's live lease (barrier, R1)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-loop-barrier-"));
  try {
    const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
    try {
      let release = (): void => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      class GatedRuntime extends FakeTurnRuntime {
        override async startTurn(...args: Parameters<FakeTurnRuntime["startTurn"]>): Promise<void> {
          await gate;
          return super.startTurn(...args);
        }
        override async turnState(): Promise<{
          state: "exited";
          exit_code: number;
          timed_out: boolean;
          started: number;
          ended: number;
          group_alive: boolean;
        }> {
          return {
            state: "exited",
            exit_code: 0,
            timed_out: false,
            started: 1,
            ended: 2,
            group_alive: false,
          };
        }
      }
      const first = context(store, "one", new GatedRuntime());
      const second = context(store, "two");
      submit(first, "add", {
        kind: "add",
        cardId: "c1",
        repo: "/repo",
        title: "T",
        brief: "brief",
        baseSha: base,
      });
      submit(first, "start", { kind: "start", cardId: "c1" });
      const running = new ReconcileLoop(first).tick();
      const deadline = performance.now() + 2_000;
      for (;;) {
        const row = store.q.get<{ lease_owner: string | null }>(
          "select lease_owner from rounds where id = 'c1:spec:1'",
        );
        if (row?.lease_owner === first.owner) break;
        if (performance.now() > deadline) throw new Error("the first loop did not claim the round");
        await Bun.sleep(5);
      }
      const blocked = await new ReconcileLoop(second).tick();
      expect(blocked.acted).toBe(false);
      expect(cardRow(store.q, "c1")?.state).toBe("running");
      release();
      expect((await running).acted).toBe(true);
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the finish fence refuses a lease that expired during the turn (A19)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-loop-expired-"));
  try {
    const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
    try {
      let release = (): void => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      class GatedRuntime extends FakeTurnRuntime {
        override async startTurn(...args: Parameters<FakeTurnRuntime["startTurn"]>): Promise<void> {
          await gate;
          return super.startTurn(...args);
        }
        override async turnState(): Promise<{
          state: "exited";
          exit_code: number;
          timed_out: boolean;
          started: number;
          ended: number;
          group_alive: boolean;
        }> {
          return {
            state: "exited",
            exit_code: 0,
            timed_out: false,
            started: 1,
            ended: 2,
            group_alive: false,
          };
        }
      }
      const ctx = context(store, "expired", new GatedRuntime());
      submit(ctx, "add", {
        kind: "add",
        cardId: "c1",
        repo: "/repo",
        title: "T",
        brief: "brief",
        baseSha: base,
      });
      submit(ctx, "start", { kind: "start", cardId: "c1" });
      const running = new ReconcileLoop(ctx).tick();
      const deadline = performance.now() + 2_000;
      for (;;) {
        const row = store.q.get<{ lease_owner: string | null }>(
          "select lease_owner from rounds where id = 'c1:spec:1'",
        );
        if (row?.lease_owner === ctx.owner) break;
        if (performance.now() > deadline) throw new Error("the loop did not claim the round");
        await Bun.sleep(5);
      }
      store.q.run("update rounds set lease_until = 0 where id = 'c1:spec:1'");
      release();
      await expect(running).rejects.toMatchObject({ code: "lease" });
      expect(cardRow(store.q, "c1")?.state).toBe("running");
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a round leased to another owner is not dispatched (A19)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-loop-lease-"));
  try {
    const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
    try {
      const ctx = context(store, "l");
      store.tx(() => {
        insertCard(store.q, {
          id: "c1",
          repo: "/repo",
          title: "T",
          brief: "brief",
          base_sha: base,
          state: "dispatch",
          stage: "spec",
          created_at_ms: 1,
        });
        store.q.run(
          "insert into rounds (id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms) values ('c1:spec:1', 'c1', 'intent', 'other', 999999, 1, 'spec', 'A', 0, 1)",
        );
      });
      const loop = new ReconcileLoop(ctx);
      expect((await loop.tick()).acted).toBe(false);
      expect(store.q.get<{ n: number }>("select count(*) as n from turns")).toEqual({ n: 0 });
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the dispatch key carries the infra retry, so a retry is a new turn (C3)", () => {
  expect(dispatchKey("c", "spec", 1, 0)).toBe("c:spec:1:0:A");
  expect(dispatchKey("c", "spec", 1, 1)).not.toBe(dispatchKey("c", "spec", 1, 0));
});

test("the outcome and the gates decide on the validated result, not on a timer", () => {
  const review = (score: number, blocking = false) => ({
    schema_version: 1 as const,
    execution_id: "e",
    stage: "spec-review" as const,
    summary: "s",
    observed_head_sha: base,
    inputs: [],
    status: "scored" as const,
    candidate: "A" as const,
    rubric_sha256: "c".repeat(64),
    categories: { correctness: { score, evidence: "e" }, tests: { score, evidence: "e" } },
    findings: blocking
      ? [{ severity: "blocking" as const, category: "correctness", summary: "s", location: "x" }]
      : [],
    outputs: [],
    prerequisite: null,
    skills_used: [],
  });
  expect(outcomeOf("spec-review", review(4), null).kind).toBe("ReviewApproved");
  expect(outcomeOf("spec-review", review(3), null).kind).toBe("ChangesRequested");
  expect(outcomeOf("spec-review", review(4, true), null).kind).toBe("ChangesRequested");
  expect(outcomeOf("spec", null, "no result").kind).toBe("StepBlocked");

  const ctx = context(
    openStore(join(mkdtempSync(join(tmpdir(), "patrol-gate-")), "db"), { nowMs: 1 }),
    "g",
  );
  const producer = {
    schema_version: 1 as const,
    execution_id: "e",
    stage: "spec" as const,
    summary: "s",
    observed_head_sha: base,
    inputs: [],
    status: "succeeded" as const,
    outputs: [{ kind: "spec", filename: "spec.md" }],
    scope: [],
    prerequisite: null,
    skills_used: [],
  };
  expect(gateFailure(ctx, "spec", producer, { "spec.md": "# Spec\n\n## Problem\nx\n" })).toContain(
    "Requirements",
  );
  expect(
    gateFailure(ctx, "spec", producer, {
      "spec.md": "# Spec\n\n## Problem\nx\n\n## Requirements\nR1: y\n",
    }),
  ).toBeNull();
  // An empty spec must not pass the plan gate vacuously (R2).
  expect(
    gateFailure(
      ctx,
      "plan",
      {
        ...producer,
        stage: "plan",
        outputs: [{ kind: "plan", filename: "plan.md" }],
        scope: ["src"],
      },
      { "plan.md": "# Plan\n\n### Task: t\nA test.\n", "spec.md": "" },
    ),
  ).not.toBeNull();
});
