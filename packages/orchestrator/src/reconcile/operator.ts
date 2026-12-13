import { nextPhase, phaseOf, producerOf } from "@patrolworks/kernel";
import type { CardRow } from "../store/rows.ts";
import {
  applyRequest,
  cardRow,
  insertCard,
  requestRow,
  setCardBrief,
  transitionCard,
} from "../store/rows.ts";
import type { LoopContext } from "./context.ts";
import { ReconcileError } from "./errors.ts";
import { record } from "./events.ts";

export type OperatorCommand =
  | { kind: "add"; cardId: string; repo: string; title: string; brief: string; baseSha: string }
  | { kind: "start"; cardId: string; brief?: string; baseSha?: string }
  | { kind: "discard"; cardId: string }
  | { kind: "approve"; cardId: string };

export type SubmitResult = { applied: boolean; cardId: string; status: string };

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

const checkId = (value: string, what: string): void => {
  if (!ID.test(value)) throw new ReconcileError(`the ${what} is not a safe identifier`, "contract");
};

const cardOrRefuse = (q: Parameters<typeof cardRow>[0], cardId: string): CardRow => {
  const card = cardRow(q, cardId);
  if (card === null) throw new ReconcileError(`card ${cardId} does not exist`, "contract");
  return card;
};

/** The operator surface of F1b2a: in-process, typed and applied once by the caller's request id (C7). */
export function submit(
  ctx: LoopContext,
  requestId: string,
  command: OperatorCommand,
): SubmitResult {
  checkId(requestId, "request id");
  checkId(command.cardId, "card id");
  return ctx.store.tx(() => {
    const seen = requestRow(ctx.store.q, requestId);
    if (seen !== null) {
      const result = JSON.parse(seen.result) as { cardId: string; status: string };
      return { applied: false, ...result };
    }
    const result = apply(ctx, command);
    applyRequest(ctx.store.q, {
      id: requestId,
      kind: command.kind,
      payload: JSON.stringify(command),
      result: JSON.stringify(result),
      nowMs: ctx.clock.now(),
    });
    return { applied: true, ...result };
  });
}

function apply(ctx: LoopContext, command: OperatorCommand): { cardId: string; status: string } {
  const nowMs = ctx.clock.now();
  switch (command.kind) {
    case "add": {
      if (command.repo !== ctx.repo)
        throw new ReconcileError("a card can only name the loop's repository", "repo");
      if (command.title.trim() === "") throw new ReconcileError("a card needs a title", "contract");
      const created = insertCard(ctx.store.q, {
        id: command.cardId,
        repo: command.repo,
        title: command.title,
        brief: command.brief,
        base_sha: command.baseSha,
        state: "idle",
        stage: "spec",
        created_at_ms: nowMs,
      });
      if (!created) throw new ReconcileError(`card ${command.cardId} already exists`, "contract");
      record(ctx.store.q, command.cardId, ["card.state"], nowMs);
      return { cardId: command.cardId, status: "idle" };
    }
    case "start": {
      if (command.brief !== undefined || command.baseSha !== undefined)
        setCardBrief(ctx.store.q, command.cardId, command.brief ?? "", command.baseSha ?? "");
      const card = cardOrRefuse(ctx.store.q, command.cardId);
      if (card.brief.trim() === "" || card.base_sha.trim() === "")
        throw new ReconcileError(`card ${card.id} has no brief or base`, "empty-brief");
      if (card.state !== "idle" && card.state !== "blocked")
        throw new ReconcileError(`card ${card.id} cannot start from ${card.state}`, "contract");
      transitionCard(ctx.store.q, card.id, "dispatch", "spec", 1, nowMs);
      ctx.store.q.run("update cards set blocked_reason = null where id = ?", card.id);
      record(ctx.store.q, card.id, ["card.state"], nowMs);
      return { cardId: card.id, status: "dispatch" };
    }
    case "discard": {
      const card = cardOrRefuse(ctx.store.q, command.cardId);
      transitionCard(ctx.store.q, card.id, "discarded", card.stage, card.round, nowMs);
      record(ctx.store.q, card.id, ["card.state"], nowMs);
      return { cardId: card.id, status: "discarded" };
    }
    case "approve": {
      const card = cardOrRefuse(ctx.store.q, command.cardId);
      if (card.state !== "awaiting_approval")
        throw new ReconcileError(`card ${card.id} is not awaiting approval`, "contract");
      const phase = nextPhase(phaseOf(card.stage));
      if (phase === null) throw new ReconcileError(`card ${card.id} has no next phase`, "contract");
      transitionCard(ctx.store.q, card.id, "dispatch", producerOf(phase), 1, nowMs);
      record(ctx.store.q, card.id, ["card.state"], nowMs);
      return { cardId: card.id, status: "dispatch" };
    }
  }
}
