import {
  isReview,
  parseResult,
  type Stage,
  type StageResult,
  type TaskEnvelope,
} from "@patrolworks/kernel";
import { resultShape } from "../harness/claude.ts";
import { type RecoveredSandbox, RuntimeRefusal } from "../runtime/port.ts";
import { recordProblem } from "../store/problems.ts";
import {
  type CardRow,
  finishTurn,
  insertTurnIntent,
  type RoundRow,
  roundRow,
  setRoundState,
  setTurnIdentity,
  setTurnState,
  type TurnRow,
  turnByKey,
} from "../store/rows.ts";
import type { LoopContext } from "./context.ts";
import { ReconcileError } from "./errors.ts";
import { commitCandidate, headOf } from "./git.ts";
import { dispatchKey, type Handoff, handoff, outputsOf, reviewRules } from "./handoff.ts";
import { decideTurn, gateFailure, outcomeOf, resultFromRow } from "./round.ts";

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

const encode = (value: unknown): Uint8Array =>
  new TextEncoder().encode(`${JSON.stringify(value)}\n`);

const sandboxName = (cardId: string, stage: Stage, attempt: number, retry: number): string =>
  `patrol-${cardId}-${stage}-${attempt}-${retry}`;

type TurnDone = { result: StageResult | null; error: string | null; head: string | null };
type TurnTick = { acted: boolean; reason: string | null };

const readResult = async (
  ctx: LoopContext,
  sandbox: string,
  stage: Stage,
  task: TaskEnvelope,
): Promise<{ result: StageResult | null; error: string | null }> => {
  let raw: string;
  try {
    raw = text(await ctx.runtime.getFile(sandbox, ".patrol/result.json", 4_000_000));
  } catch {
    return { result: null, error: "the harness wrote no result" };
  }
  try {
    // The kernel parser is the only admission path: a missing, invalid or foreign result is a typed failure (C4).
    return {
      result: parseResult(raw, task, isReview(stage) ? reviewRules(ctx) : null),
      error: null,
    };
  } catch (error) {
    return { result: null, error: error instanceof Error ? error.message : String(error) };
  }
};

const readOutputs = async (
  ctx: LoopContext,
  sandbox: string,
  stage: Stage,
): Promise<{ files: Record<string, string>; missing: string[] }> => {
  const files: Record<string, string> = {};
  const missing: string[] = [];
  const read = async (filename: string): Promise<void> => {
    try {
      files[filename] = text(await ctx.runtime.getFile(sandbox, filename, 4_000_000));
    } catch {
      // A missing or unreadable required output is a typed gate failure, never an empty file (A5, class 13).
      missing.push(filename);
    }
  };
  for (const filename of Object.values(outputsOf(stage))) await read(filename);
  // The plan gate reads the spec the plan must cover; it is in the plan worktree at the spec head.
  if (stage === "plan") await read("spec.md");
  return { files, missing };
};

const headFromResult = (result: StageResult | null): string | null =>
  result !== null && "observed_head_sha" in result ? result.observed_head_sha : null;

/** One turn: the intent, the sandbox, the result and the decision; a terminal adopted turn is never re-run. */
export async function runTurn(
  ctx: LoopContext,
  card: CardRow,
  live: Set<string>,
  attempt: number,
): Promise<TurnTick> {
  const stage = card.stage;
  const key = dispatchKey(card.id, stage, attempt, 0);
  const roundId = `${card.id}:${stage}:${attempt}`;
  const sandbox = sandboxName(card.id, stage, attempt, 0);

  let plan: Handoff;
  try {
    plan = handoff(ctx, card, { stage, attempt, candidate: "A", infraRetry: 0, feedback: [] });
  } catch (error) {
    if (!(error instanceof ReconcileError)) throw error;
    return blockCard(ctx, card, error.message);
  }

  // The lease is claimed before a recovery or a finish: an expired lease must never let a recover remove the
  // record/worktree and then fail the decision (A13, A19).
  const round = ctx.store.tx(() => {
    const found = ctx.store.q.get<RoundRow>(
      "select id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms from rounds where id = ?",
      roundId,
    );
    if (found !== null) return found;
    ctx.store.q.run(
      "insert into rounds (id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms) values (?, ?, 'intent', null, null, ?, ?, 'A', 0, ?)",
      roundId,
      card.id,
      attempt,
      stage,
      ctx.clock.now(),
    );
    const created = ctx.store.q.get<RoundRow>(
      "select id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms from rounds where id = ?",
      roundId,
    );
    if (created === null) throw new Error(`round ${roundId} was not stored`);
    return created;
  });
  const lease = ctx.store.tx(() =>
    ctx.store.claimRound(round.id, ctx.owner, ctx.leaseTtlMs, ctx.clock.now()),
  );
  if (lease === null) return { acted: false, reason: null };

  const existing = ctx.store.tx(() => turnByKey(ctx.store.q, key));
  if (existing !== null && existing.state !== "intent" && existing.state !== "running")
    return finish(ctx, card, existing, attempt, {
      result: resultFromRow(existing),
      error: existing.result_status === "failed" ? "the turn failed" : null,
      head: headFromResult(resultFromRow(existing)),
    });
  if (existing !== null && !live.has(key)) {
    const held = roundRow(ctx.store.q, existing.round_id);
    // A live lease held by another loop is their turn: this loop does no work and marks nothing uncertain.
    if (
      held !== null &&
      held.lease_owner !== null &&
      held.lease_owner !== ctx.owner &&
      (held.lease_until ?? 0) > ctx.clock.now()
    )
      return { acted: false, reason: "another loop owns the round" };
    // F1b2b: recover the sandbox this process did not spawn, adopt a valid result, or re-run the same key once.
    if (existing.sandbox === null) {
      ctx.store.tx(() => {
        setTurnState(ctx.store.q, existing.id, "uncertain");
        setRoundState(ctx.store.q, existing.round_id, "uncertain");
      });
      return blockCard(ctx, card, `turn ${key} has no sandbox to recover`);
    }
    let recovered: RecoveredSandbox;
    try {
      recovered = await ctx.runtime.recover(existing.sandbox);
    } catch (error) {
      if (error instanceof RuntimeRefusal && error.code === "group") {
        ctx.store.tx(() => {
          setTurnState(ctx.store.q, existing.id, "uncertain");
          setRoundState(ctx.store.q, existing.round_id, "uncertain");
        });
        return blockCard(ctx, card, `turn ${key} cannot be proven: ${error.message}`);
      }
      throw error;
    }
    if (recovered.result !== null && isReview(stage)) {
      try {
        const result = parseResult(
          recovered.result,
          plan.task,
          isReview(stage) ? reviewRules(ctx) : null,
        );
        return finish(ctx, card, existing, attempt, {
          result,
          error: null,
          head: headFromResult(result),
        });
      } catch (error) {
        return finish(ctx, card, existing, attempt, {
          result: null,
          error: error instanceof Error ? error.message : String(error),
          head: null,
        });
      }
    }
    // A producer result is not adopted: its outputs/gates/commit need the live worktree, so the turn re-runs.
    ctx.store.tx(() => setTurnState(ctx.store.q, existing.id, "intent"));
  }
  if (existing !== null && live.has(key)) return { acted: false, reason: null };

  const prepared = ctx.store.tx(() => {
    const turn = insertTurnIntent(ctx.store.q, {
      id: key,
      roundId: round.id,
      dispatchKey: key,
      stage,
      candidate: "A",
      infraRetry: 0,
      sandbox,
      nowMs: ctx.clock.now(),
    });
    setTurnState(ctx.store.q, turn.row.id, "running");
    setRoundState(ctx.store.q, round.id, "running");
    for (const kind of ["round.claimed", "turn.started"] as const)
      ctx.store.q.run(
        "insert into events (card_id, kind, at_ms) values (?, ?, ?)",
        card.id,
        kind,
        ctx.clock.now(),
      );
    ctx.store.q.run(
      "update cards set state = 'running', updated_at_ms = ? where id = ?",
      ctx.clock.now(),
      card.id,
    );
    ctx.store.q.run(
      "insert into events (card_id, kind, at_ms) values (?, 'card.state', ?)",
      card.id,
      ctx.clock.now(),
    );
    return turn.row;
  });

  live.add(key);
  let done: TurnDone = { result: null, error: null, head: null };
  const cleanup: string[] = [];
  const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error);
  try {
    await ctx.runtime.create({ name: sandbox, repo: ctx.repo, baseSha: plan.baseSha });
    await ctx.runtime.putFile(sandbox, ".patrol/task.json", encode(plan.task));
    for (const input of plan.inputs) await ctx.runtime.putFile(sandbox, input.path, input.data);
    if (isReview(stage))
      await ctx.runtime.putFile(
        sandbox,
        ".patrol/rubric.json",
        encode(
          ctx.rubric.document ?? { categories: ctx.rubric.categories, sha256: ctx.rubric.sha256 },
        ),
      );
    let leaseLost = false;
    const runAndRead = async (
      turnId: string,
      task: TaskEnvelope,
    ): Promise<{ result: StageResult | null; error: string | null }> => {
      const command = await ctx.harness.command(task);
      await ctx.runtime.startTurn(sandbox, turnId, command, ctx.deadlineMs);
      // The identity row is written after each spawn, never in the dispatch transaction (C1).
      const identity = ctx.runtime.turnIdentity(sandbox, turnId);
      if (identity !== null)
        ctx.store.tx(() =>
          setTurnIdentity(ctx.store.q, key, identity.pid, identity.identity ?? ""),
        );
      const started = ctx.clock.now();
      let renewAt = started + Math.floor(ctx.leaseTtlMs / 3);
      for (;;) {
        const state = await ctx.runtime.turnState(sandbox, turnId);
        if (state.state === "exited" || state.timed_out) break;
        const nowMs = ctx.clock.now();
        if (nowMs >= renewAt) {
          const renewed = ctx.store.tx(() =>
            ctx.store.renewLease(round.id, ctx.owner, ctx.leaseTtlMs, nowMs),
          );
          if (!renewed) {
            leaseLost = true;
            await ctx.runtime.stopTurn(sandbox, turnId);
            break;
          }
          renewAt = nowMs + Math.floor(ctx.leaseTtlMs / 3);
        }
        if (nowMs > started + ctx.deadlineMs + 5_000) {
          await ctx.runtime.stopTurn(sandbox, turnId);
          break;
        }
        await ctx.clock.sleep(ctx.pollMs);
      }
      if (leaseLost) return { result: null, error: "the round lease was lost during the turn" };
      return readResult(ctx, sandbox, stage, task);
    };

    /** The result, and the gate of its outputs: a refusal is whatever the kernel says, parser or gate (class 13). */
    const evaluate = async (
      result: StageResult | null,
      error: string | null,
    ): Promise<{ result: StageResult | null; error: string | null }> => {
      if (error !== null || result === null) return { result, error };
      if (isReview(stage)) return { result, error: null };
      if (stage !== "spec" && stage !== "plan") return { result, error: null };
      const outputs = await readOutputs(ctx, sandbox, stage);
      const gate =
        outputs.missing.length > 0
          ? `missing outputs: ${outputs.missing.join(", ")}`
          : gateFailure(ctx, stage, result, outputs.files);
      return { result, error: gate };
    };

    const read = await runAndRead(key, plan.task);
    let evaluated = await evaluate(read.result, read.error);
    // A refusal — the parser's or a gate's — gets a bounded repair in the same sandbox: the validator's message and
    // the expected shape go into the next task and `.patrol/repair.json`; the kernel stays the only admission (C4).
    const maxRepairs = ctx.rules.maxRepairs ?? 1;
    let repairs = 0;
    let lastTurnId = key;
    while (evaluated.error !== null && !leaseLost && repairs < maxRepairs) {
      // Settle the previous turn's teardown before the next turn overwrites the sandbox record (A12).
      await ctx.runtime.stopTurn(sandbox, lastTurnId);
      repairs += 1;
      const feedback = `the kernel refused the previous turn: ${evaluated.error}. Expected shape: ${resultShape(stage)}`;
      const repairTask: TaskEnvelope = {
        ...plan.task,
        feedback: [...plan.task.feedback, feedback],
      };
      await ctx.runtime.putFile(sandbox, ".patrol/task.json", encode(repairTask));
      await ctx.runtime.putFile(
        sandbox,
        ".patrol/repair.json",
        encode({ attempt: repairs, error: evaluated.error, expected: resultShape(stage) }),
      );
      lastTurnId = `${key}#repair-${repairs}`;
      const again = await runAndRead(lastTurnId, repairTask);
      evaluated = await evaluate(again.result, again.error);
    }
    done = { result: evaluated.result, error: evaluated.error, head: null };
    if (evaluated.result !== null && !isReview(stage)) {
      if (done.error === null) {
        const committed = commitCandidate({
          repo: ctx.repo,
          workspace: ctx.runtime.workspace(sandbox),
          branch: `patrol/${card.id}/${stage}`,
          message: `patrol: ${card.id} ${stage} attempt ${attempt}`,
          nowMs: ctx.clock.now(),
          home: ctx.home,
        });
        done.head = committed.head;
      }
    }
  } catch (error) {
    done = { result: null, error: messageOf(error), head: null };
  } finally {
    live.delete(key);
    try {
      await ctx.runtime.stopTurn(sandbox, key);
    } catch (error) {
      cleanup.push(`stop: ${messageOf(error)}`);
    }
    try {
      await ctx.runtime.destroy(sandbox);
    } catch (error) {
      cleanup.push(`destroy: ${messageOf(error)}`);
    }
  }
  if (cleanup.length > 0)
    done = {
      result: done.result,
      error: [done.error, ...cleanup].filter((part) => part !== null && part !== "").join("; "),
      head: done.head,
    };
  return finish(ctx, card, prepared, attempt, done);
}

/** The decision is applied once, in one transaction, behind the round's lease (A19). */
function finish(
  ctx: LoopContext,
  card: CardRow,
  turn: TurnRow,
  attempt: number,
  done: TurnDone,
): TurnTick {
  const outcome = outcomeOf(card.stage, done.result, done.error);
  const decided = decideTurn(card.stage, attempt, outcome, ctx.rules);
  const status = done.error !== null ? "failed" : (done.result?.status ?? "failed");
  const accepted = done.error === null && done.result !== null;
  const nowMs = ctx.clock.now();
  if (decided.cardState === "awaiting_ci") {
    const head = headOf(ctx.repo, card.id, "build", ctx.home, nowMs);
    if (head === null)
      throw new ReconcileError(`card ${card.id} has no build head to publish`, "order");
    decided.publish = {
      repo: ctx.repo,
      baseSha: card.base_sha,
      branch: `patrol/${card.id}/build`,
      head,
    };
  }
  ctx.store.tx(() => {
    const held = ctx.store.q.get<{ lease_owner: string | null; lease_until: number | null }>(
      "select lease_owner, lease_until from rounds where id = ?",
      turn.round_id,
    );
    if (held === null || held.lease_owner !== ctx.owner || (held.lease_until ?? 0) <= nowMs)
      throw new ReconcileError(`round ${turn.round_id} is not leased to ${ctx.owner}`, "lease");
    finishTurn(
      ctx.store.q,
      turn.id,
      accepted ? "accepted" : "failed",
      status,
      done.result === null ? null : JSON.stringify(done.result),
    );
    setRoundState(ctx.store.q, turn.round_id, accepted ? "accepted" : "failed");
    ctx.store.q.run(
      "update cards set state = ?, stage = ?, round = ?, blocked_reason = ?, updated_at_ms = ? where id = ?",
      decided.cardState,
      decided.stage,
      decided.attempt,
      decided.cardState === "blocked"
        ? (decided.reason ?? done.error ?? "the turn was blocked")
        : null,
      nowMs,
      card.id,
    );
    for (const kind of ["turn.finished", "decision.made"] as const)
      ctx.store.q.run(
        "insert into events (card_id, kind, at_ms) values (?, ?, ?)",
        card.id,
        kind,
        nowMs,
      );
    if (decided.cardState !== card.state)
      ctx.store.q.run(
        "insert into events (card_id, kind, at_ms) values (?, 'card.state', ?)",
        card.id,
        nowMs,
      );
    if (decided.publish !== null)
      ctx.store.q.run(
        "insert into outbox (id, kind, payload, created_at_ms, sent_at_ms) values (?, 'branch.publish', ?, ?, null) on conflict(id) do nothing",
        `${turn.dispatch_key}:publish`,
        JSON.stringify(decided.publish),
        nowMs,
      );
  });
  ctx.store.tx(() => ctx.store.releaseLease(turn.round_id, ctx.owner));
  ctx.store.tx(() =>
    ctx.store.q.run(
      "insert into events (card_id, kind, at_ms) values (?, 'round.released', ?)",
      card.id,
      ctx.clock.now(),
    ),
  );
  return { acted: true, reason: accepted ? null : (done.error ?? "the turn failed") };
}

/**
 * Blocks the card and records the `problem` in the **same transaction** (A2): the card that failed carries the structured
 * record of why, and a replay of the same failure adds no occurrence. A3's improvement card is enqueued from the same
 * seam, on `not_delivered` and `new` only.
 */
function blockCard(ctx: LoopContext, card: CardRow, reason: string): TurnTick {
  const nowMs = ctx.clock.now();
  ctx.store.tx(() => {
    ctx.store.q.run(
      "update cards set state = 'blocked', blocked_reason = ?, updated_at_ms = ? where id = ?",
      reason,
      nowMs,
      card.id,
    );
    recordProblem(ctx.store.q, {
      // The class is the reason's own: a gate, a contract refusal or a runtime refusal says which. `21` is the
      // catch-all "a problem the predecessor solved" class only when nothing narrower is known, which this seam cannot
      // decide alone — so the source and the reason carry the detail and the class is the loop's.
      failure_class: "13",
      card_id: card.id,
      sha: null,
      source: card.stage,
      replay_key: `${card.id}:${card.stage}:${card.round}:${reason}`.slice(0, 500),
      occurred_at: new Date(nowMs).toISOString(),
    });
    for (const kind of ["decision.made", "card.state"] as const)
      ctx.store.q.run(
        "insert into events (card_id, kind, at_ms) values (?, ?, ?)",
        card.id,
        kind,
        nowMs,
      );
  });
  return { acted: true, reason };
}
