import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256Hex } from "@patrolworks/kernel";
import {
  cardRow,
  F1_GATES,
  loopContext,
  openStore,
  ReconcileLoop,
  submit,
} from "@patrolworks/orchestrator";
import { systemClock } from "@patrolworks/platform";
import { FakeCi, FakeForge, FakeTurnRuntime, StaticHarness } from "@patrolworks/testing";

const git = (cwd: string, args: readonly string[]): string => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: cwd },
  });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

class RecoveringRuntime extends FakeTurnRuntime {
  recovered = 0;
  starts = 0;
  answer: string | null = null;

  override async recover(): Promise<{ result: string | null }> {
    this.recovered += 1;
    return { result: this.answer };
  }

  override async startTurn(...args: Parameters<FakeTurnRuntime["startTurn"]>): Promise<void> {
    this.starts += 1;
    await super.startTurn(...args);
  }

  override async turnState(...args: Parameters<FakeTurnRuntime["turnState"]>) {
    const state = await super.turnState(...args);
    return this.starts > 0
      ? {
          state: "exited" as const,
          exit_code: 0,
          timed_out: false,
          started: state.started ?? 1,
          ended: 2,
          group_alive: false,
        }
      : state;
  }
}

function rig(stage: "spec" | "spec-review", brief: string, spec: string) {
  const dir = mkdtempSync(join(tmpdir(), "patrol-resume-"));
  const repo = join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, ["init", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.test"]);
  git(repo, ["config", "user.name", "test"]);
  writeFileSync(join(repo, "a.txt"), "a\n");
  git(repo, ["add", "a.txt"]);
  git(repo, ["commit", "-m", "base"]);
  writeFileSync(join(repo, "spec.md"), spec);
  git(repo, ["add", "spec.md"]);
  git(repo, ["commit", "-m", "spec"]);
  const specHead = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["branch", "patrol/c1/spec", specHead]);
  const base = git(repo, ["rev-list", "--max-parents=0", "HEAD"]);
  const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
  const runtime = new RecoveringRuntime();
  const ctx = loopContext({
    store,
    runtime,
    forge: new FakeForge(),
    ci: new FakeCi(),
    clock: systemClock,
    rules: { handoff: "automatic", max_review_attempts: 1, maxRepairs: 0 },
    repo,
    profile: { name: "f1", sha256: "b".repeat(64) },
    rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
    harness: new StaticHarness("fake", ["true"]),
    home: dir,
    owner: "resume",
    leaseTtlMs: 300_000,
    deadlineMs: 60_000,
    pollMs: 5,
    gatePolicy: F1_GATES,
  });
  submit(ctx, "add", {
    kind: "add",
    cardId: "c1",
    repo,
    title: "Resume",
    brief,
    baseSha: base,
  });
  store.tx(() => {
    store.q.run(
      "update cards set state = 'running', stage = ?, round = 1, updated_at_ms = 1 where id = 'c1'",
      stage,
    );
    store.q.run(
      "insert into rounds (id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms) values (?, 'c1', 'running', 'old', 1, 1, ?, 'A', 0, 1)",
      `c1:${stage}:1`,
      stage,
    );
    store.q.run(
      "insert into turns (id, round_id, dispatch_key, state, result_json, created_at_ms, stage, candidate, infra_retry, sandbox) values (?, ?, ?, 'running', null, 1, ?, 'A', 0, 'patrol-c1-spec-1-0')",
      `c1:${stage}:1:0:A`,
      `c1:${stage}:1`,
      `c1:${stage}:1:0:A`,
      stage,
    );
  });
  return {
    dir,
    repo,
    specHead,
    base,
    store,
    runtime,
    ctx,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const score = (r: ReturnType<typeof rig>, brief: string, spec: string): string =>
  JSON.stringify({
    schema_version: 1,
    execution_id: "c1:spec-review:1:0:A",
    stage: "spec-review",
    summary: "the recovered review",
    observed_head_sha: r.specHead,
    inputs: [
      { kind: "brief", id: "brief.md", sha256: sha256Hex(new TextEncoder().encode(brief)) },
      { kind: "spec", id: "spec.md", sha256: sha256Hex(new TextEncoder().encode(spec)) },
    ],
    status: "scored",
    candidate: "A",
    rubric_sha256: "c".repeat(64),
    categories: { correctness: { score: 4, evidence: "e" }, tests: { score: 4, evidence: "e" } },
    findings: [],
  });

test("a review result is adopted under an expired lease and the worktree is not re-run (R1)", async () => {
  const brief = "# Brief\n\nResume.\n";
  const spec = "# Spec\n\n## Problem\nx\n\n## Requirements\nR1: y\n";
  const r = rig("spec-review", brief, spec);
  try {
    r.runtime.answer = score(r, brief, spec);
    await new ReconcileLoop(r.ctx).tick();
    expect(r.runtime.starts).toBe(0);
    expect(cardRow(r.store.q, "c1")).toMatchObject({ state: "dispatch", stage: "plan", round: 1 });
  } finally {
    r.store.close();
    r.cleanup();
  }
}, 60_000);

test("a producer result is never adopted: its outputs/gates/commit need the worktree (R1)", async () => {
  const brief = "# Brief\n\nResume.\n";
  const spec = "# Spec\n\n## Problem\nx\n\n## Requirements\nR1: y\n";
  const r = rig("spec", brief, spec);
  try {
    r.runtime.answer = JSON.stringify({
      schema_version: 1,
      execution_id: "c1:spec:1:0:A",
      stage: "spec",
      summary: "recovered producer",
      observed_head_sha: r.base,
      inputs: [
        { kind: "brief", id: "brief.md", sha256: sha256Hex(new TextEncoder().encode(brief)) },
      ],
      status: "succeeded",
      outputs: [{ kind: "spec", filename: "spec.md" }],
    });
    await new ReconcileLoop(r.ctx).tick();
    expect(r.runtime.starts).toBe(1);
    expect(cardRow(r.store.q, "c1")?.state).toBe("blocked");
  } finally {
    r.store.close();
    r.cleanup();
  }
}, 60_000);

test("a foreign live lease is never recovered from (R1)", async () => {
  const brief = "# Brief\n\nResume.\n";
  const spec = "# Spec\n\n## Problem\nx\n\n## Requirements\nR1: y\n";
  const r = rig("spec", brief, spec);
  try {
    r.store.tx(() => {
      r.store.q.run(
        "update rounds set lease_owner = 'other', lease_until = 9999999999999 where id = 'c1:spec:1'",
      );
      r.store.q.run("update cards set state = 'dispatch' where id = 'c1'");
    });
    const tick = await new ReconcileLoop(r.ctx).tick();
    expect(tick.acted).toBe(false);
    expect(r.runtime.recovered).toBe(0);
  } finally {
    r.store.close();
    r.cleanup();
  }
}, 60_000);
