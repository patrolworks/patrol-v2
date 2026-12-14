import type { Stage } from "@patrolworks/kernel";

/** The F1 card states, as the kernel flow and the store carry them. */
export type CardState =
  | "idle"
  | "dispatch"
  | "running"
  | "awaiting_ci"
  | "awaiting_approval"
  | "ready"
  | "blocked"
  | "done"
  | "discarded"
  | "cancelled"
  | "accepted";

/** The F1 transitions the board stream carries; F1b may widen the union, never the shape. */
export type FlowEventKind =
  | "card.state"
  | "round.claimed"
  | "round.released"
  | "turn.started"
  | "turn.finished"
  | "decision.made";

export type CardSummary = {
  id: string;
  repo: string;
  title: string;
  state: CardState;
  stage: Stage;
  /** The current round number; 0 before the first round. */
  round: number;
  /** Epoch milliseconds, explicit. */
  updatedAtMs: number;
  /** Stored explanation for a blocked card. Redact and bound it before operator output. */
  blockedReason?: string;
};

/** One board event: no payload in F1 (F1b widens it, the shape stays). */
export type FlowEvent = {
  /** Monotonic and strictly increasing. */
  cursor: number;
  cardId: string;
  kind: FlowEventKind;
  atMs: number;
};

/**
 * The read port the F1c board/CLI consumes (agreed with muse on issue #8): deterministic order, explicit
 * absence, and a cursor that survives an empty page.
 */
export interface BoardReader {
  board(): Promise<readonly CardSummary[]>;
  show(id: string): Promise<CardSummary | null>;
  eventsSince(cursor: number): Promise<readonly FlowEvent[]>;
}
