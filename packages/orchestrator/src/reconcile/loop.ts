import { decide } from "@patrolworks/kernel";
import {
  activeCards,
  type CardRow,
  roundRow,
  setRoundState,
  setTurnState,
  turnByKey,
} from "../store/rows.ts";
import type { LoopContext } from "./context.ts";
import { record } from "./events.ts";
import { headOf } from "./git.ts";
import { flush } from "./outbox.ts";
import { CiUnavailable } from "./ports.ts";
import { runTurn } from "./turn.ts";

export type TickResult = { acted: boolean; reason: string | null };

/**
 * The F1 reconcile loop: one card per tick, one transition, the outbox flushed first. The live set is the proof of
 * the turns this process owns; a running turn outside it is uncertain and is never re-run (C4, A11, A13).
 */
export class ReconcileLoop {
  private readonly live = new Set<string>();
  private stopping = false;

  constructor(private readonly ctx: LoopContext) {}

  /** Marks the loop as stopping and aborts watchers; it performs no I/O. */
  stop(): void {
    this.stopping = true;
  }

  async tick(): Promise<TickResult> {
    if (this.stopping) return { acted: false, reason: "stopping" };
    await flush(this.ctx);
    const cards = this.ctx.store.tx(() => activeCards(this.ctx.store.q));
    for (const card of cards) {
      if (card.state === "dispatch")
        return runTurn(this.ctx, card, this.live, card.round === 0 ? 1 : card.round);
      if (card.state === "awaiting_ci") return this.awaitCi(card);
      if (card.state === "running") return this.unsettled(card);
    }
    return { acted: false, reason: null };
  }

  /** A test and the daemon both drive this; the bound turns a stuck loop into a named failure. */
  async runUntilIdle(max = 200): Promise<void> {
    for (let index = 0; index < max; index += 1) {
      const result = await this.tick();
      if (!result.acted) return;
    }
    throw new Error(`the loop did not settle within ${max} ticks`);
  }

  private unsettled(card: CardRow): TickResult {
    const nowMs = this.ctx.clock.now();
    const attempt = card.round === 0 ? 1 : card.round;
    const round = roundRow(this.ctx.store.q, `${card.id}:${card.stage}:${attempt}`);
    // Another live loop owns the round: this loop does no work and touches nothing (A19).
    if (
      round !== null &&
      round.lease_owner !== null &&
      round.lease_owner !== this.ctx.owner &&
      (round.lease_until ?? 0) > nowMs
    )
      return { acted: false, reason: "another loop owns the round" };
    this.ctx.store.tx(() => {
      // F1b2a has no recovery: the turn is uncertain and is surfaced, never adopted or re-run (C4, A11).
      const key = `${card.id}:${card.stage}:${card.round === 0 ? 1 : card.round}:0:A`;
      const turn = turnByKey(this.ctx.store.q, key);
      if (turn !== null) {
        setTurnState(this.ctx.store.q, turn.id, "uncertain");
        setRoundState(this.ctx.store.q, turn.round_id, "uncertain");
      }
      this.ctx.store.q.run(
        "update cards set state = 'blocked', blocked_reason = ?, updated_at_ms = ? where id = ?",
        `card ${card.id} was running with no live turn`,
        nowMs,
        card.id,
      );
      record(this.ctx.store.q, card.id, ["decision.made", "card.state"], nowMs);
    });
    return { acted: true, reason: `card ${card.id} was running with no live turn` };
  }

  private async awaitCi(card: CardRow): Promise<TickResult> {
    const roundId = `${card.id}:${card.stage}:${card.round}`;
    const lease = this.ctx.store.tx(() =>
      this.ctx.store.claimRound(roundId, this.ctx.owner, this.ctx.leaseTtlMs, this.ctx.clock.now()),
    );
    if (lease === null) return { acted: false, reason: null };
    try {
      const buildHead = headOf(
        this.ctx.repo,
        card.id,
        "build",
        this.ctx.home,
        this.ctx.clock.now(),
      );
      let verdict: "success" | "failure" | "pending" | "infra";
      try {
        verdict = await this.ctx.ci.verdict({
          cardId: card.id,
          stage: card.stage,
          head: buildHead,
        });
      } catch (error) {
        // No CI port in this phase: the card stays at `awaiting_ci`, no verdict is invented, and the run records
        // `ci: not-run` in its evidence (F1d-real, #59 point 8).
        if (error instanceof CiUnavailable) return { acted: false, reason: error.reason };
        throw error;
      }
      if (verdict === "pending") return { acted: false, reason: "CI is still running" };
      const decision = decide(
        { stage: card.stage, attempt: card.round },
        { kind: "BuildVerdict", ci: verdict },
        this.ctx.rules,
      );
      const nowMs = this.ctx.clock.now();
      // The CI read took time: the fence is the owner and a live lease, renewed or not (A19).
      if (
        !this.ctx.store.tx(() =>
          this.ctx.store.renewLease(roundId, this.ctx.owner, this.ctx.leaseTtlMs, nowMs),
        )
      )
        return { acted: false, reason: "the round lease expired before the CI decision" };
      this.ctx.store.tx(() => {
        const state =
          decision.kind === "MarkReady"
            ? "ready"
            : decision.kind === "Done"
              ? "done"
              : decision.kind === "Dispatch"
                ? "dispatch"
                : decision.kind === "AwaitCi"
                  ? "awaiting_ci"
                  : "blocked";
        const stage = decision.kind === "Dispatch" ? decision.stage : card.stage;
        const attempt = decision.kind === "Dispatch" ? decision.attempt : card.round;
        const reason =
          decision.kind === "Block" || decision.kind === "RecordViolation"
            ? decision.reason
            : state === "blocked"
              ? "the CI verdict blocked the card"
              : null;
        this.ctx.store.q.run(
          "update cards set state = ?, stage = ?, round = ?, blocked_reason = ?, updated_at_ms = ? where id = ?",
          state,
          stage,
          attempt,
          reason,
          nowMs,
          card.id,
        );
        record(this.ctx.store.q, card.id, ["decision.made", "card.state"], nowMs);
      });
      return { acted: true, reason: null };
    } finally {
      this.ctx.store.tx(() => this.ctx.store.releaseLease(roundId, this.ctx.owner));
    }
  }
}
