import { STAGES, type Stage } from "@patrolworks/kernel";
import type { BoardReader, CardState, CardSummary, FlowEvent, FlowEventKind } from "../board.ts";
import type { Querier } from "../store/db.ts";

const STAGE = new Set<string>(STAGES);
const KIND = new Set<string>([
  "card.state",
  "round.claimed",
  "round.released",
  "turn.started",
  "turn.finished",
  "decision.made",
]);

/** A row the reader cannot interpret is a data error the caller names, never a soft state (class 13). */
export class BoardDataError extends Error {
  constructor(
    message: string,
    readonly code: "stage" | "kind" | "state",
  ) {
    super(message);
    this.name = "BoardDataError";
  }
}

type CardQuery = {
  id: string;
  repo: string;
  title: string;
  state: string;
  stage: string;
  round: number;
  updated_at_ms: number;
  blocked_reason: string | null;
};

const summary = (row: CardQuery): CardSummary => {
  if (!STAGE.has(row.stage))
    throw new BoardDataError(`card ${row.id} has stage ${row.stage}`, "stage");
  return {
    id: row.id,
    repo: row.repo,
    title: row.title,
    state: row.state as CardState,
    stage: row.stage as Stage,
    round: row.round,
    updatedAtMs: row.updated_at_ms,
    ...(row.state === "blocked" && row.blocked_reason !== null
      ? { blockedReason: row.blocked_reason }
      : {}),
  };
};

/**
 * The real `BoardReader`: a **read-only** store handle, the deterministic order the port promises, an explicit
 * absence for a card, and a cursor that only grows (`events.seq`).
 */
export class StoreBoard implements BoardReader {
  constructor(private readonly q: Querier) {}

  async board(): Promise<readonly CardSummary[]> {
    return this.q
      .all<CardQuery>(
        "select id, repo, title, state, stage, round, updated_at_ms, blocked_reason from cards order by updated_at_ms desc, id asc",
      )
      .map(summary);
  }

  async show(id: string): Promise<CardSummary | null> {
    const row = this.q.get<CardQuery>(
      "select id, repo, title, state, stage, round, updated_at_ms, blocked_reason from cards where id = ?",
      id,
    );
    return row === null ? null : summary(row);
  }

  async eventsSince(cursor: number): Promise<readonly FlowEvent[]> {
    return this.q
      .all<{ seq: number; card_id: string; kind: string; at_ms: number }>(
        "select seq, card_id, kind, at_ms from events where seq > ? order by seq asc",
        cursor,
      )
      .map((row) => {
        if (!KIND.has(row.kind))
          throw new BoardDataError(`event ${row.seq} has kind ${row.kind}`, "kind");
        return {
          cursor: row.seq,
          cardId: row.card_id,
          kind: row.kind as FlowEventKind,
          atMs: row.at_ms,
        };
      });
  }
}
