import type { ExecState, Stage } from "@patrolworks/kernel";
import type { CardState, FlowEventKind } from "../board.ts";
import type { Querier } from "./db.ts";

/** The stored card row; the loop reads it and never holds a worktree path or a pid from it (class 22). */
export type CardRow = {
  id: string;
  repo: string;
  title: string;
  brief: string;
  base_sha: string;
  blocked_reason: string | null;
  state: CardState;
  stage: Stage;
  round: number;
  updated_at_ms: number;
  created_at_ms: number;
};

export type RoundRow = {
  id: string;
  card_id: string;
  state: ExecState;
  lease_owner: string | null;
  lease_until: number | null;
  attempt: number;
  stage: Stage;
  slot: string;
  infra_retry: number;
  created_at_ms: number;
};

export type TurnRow = {
  id: string;
  round_id: string;
  dispatch_key: string;
  state: ExecState;
  result_json: string | null;
  created_at_ms: number;
  stage: Stage;
  candidate: string;
  infra_retry: number;
  result_status: string | null;
  sandbox: string | null;
  pid: number | null;
  identity: string | null;
};

export type OutboxRow = {
  id: string;
  kind: string;
  payload: string;
  created_at_ms: number;
  sent_at_ms: number | null;
};

export type RequestRow = {
  id: string;
  kind: string;
  payload: string;
  result: string;
  applied_at_ms: number;
  created_at_ms: number;
};

const CARD =
  "id, repo, title, brief, base_sha, blocked_reason, state, stage, round, updated_at_ms, created_at_ms";
const ROUND =
  "id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms";
const TURN =
  "id, round_id, dispatch_key, state, result_json, created_at_ms, stage, candidate, infra_retry, result_status, sandbox, pid, identity";

export const cardRow = (q: Querier, id: string): CardRow | null =>
  q.get<CardRow>(`select ${CARD} from cards where id = ?`, id);

/** The cards a tick may look at, oldest activity first, in a deterministic order. */
export const activeCards = (q: Querier): CardRow[] =>
  q.all<CardRow>(
    `select ${CARD} from cards where state in ('dispatch','running','awaiting_ci','awaiting_approval')
     order by updated_at_ms asc, id asc`,
  );

export const allCards = (q: Querier): CardRow[] =>
  q.all<CardRow>(`select ${CARD} from cards order by updated_at_ms asc, id asc`);

export const insertCard = (
  q: Querier,
  card: Pick<CardRow, "id" | "repo" | "title" | "brief" | "base_sha" | "state" | "stage"> & {
    created_at_ms: number;
  },
): boolean =>
  q.run(
    `insert into cards (id, repo, title, brief, base_sha, state, stage, round, updated_at_ms, created_at_ms)
     values (?, ?, ?, ?, ?, ?, ?, 0, ?, ?) on conflict(id) do nothing`,
    card.id,
    card.repo,
    card.title,
    card.brief,
    card.base_sha,
    card.state,
    card.stage,
    card.created_at_ms,
    card.created_at_ms,
  ) === 1;

/**
 * The brief and the base are written once: a second write changes no row (the operator may set them on `add`, or
 * on `start` when the card was created empty). Empty base/brief are refused by the loop before a dispatch.
 */
export const setCardBrief = (q: Querier, id: string, brief: string, baseSha: string): boolean =>
  q.run(
    "update cards set brief = ?, base_sha = ?, updated_at_ms = updated_at_ms where id = ? and brief = '' and base_sha = ''",
    brief,
    baseSha,
    id,
  ) === 1;

export const setBlockedReason = (q: Querier, id: string, reason: string | null): boolean =>
  q.run("update cards set blocked_reason = ? where id = ?", reason, id) === 1;

export const transitionCard = (
  q: Querier,
  id: string,
  state: CardState,
  stage: Stage,
  round: number,
  nowMs: number,
): boolean =>
  q.run(
    "update cards set state = ?, stage = ?, round = ?, updated_at_ms = ? where id = ?",
    state,
    stage,
    round,
    nowMs,
    id,
  ) === 1;

export const roundRow = (q: Querier, id: string): RoundRow | null =>
  q.get<RoundRow>(`select ${ROUND} from rounds where id = ?`, id);

/** The one round of a stage attempt; a second ensure returns the existing row. */
export const ensureRound = (
  q: Querier,
  round: {
    id: string;
    cardId: string;
    stage: Stage;
    attempt: number;
    slot: string;
    infraRetry: number;
    nowMs: number;
  },
): RoundRow => {
  const existing = q.get<RoundRow>(
    `select ${ROUND} from rounds where card_id = ? and stage = ? and attempt = ?`,
    round.cardId,
    round.stage,
    round.attempt,
  );
  if (existing !== null) return existing;
  q.run(
    `insert into rounds (id, card_id, state, lease_owner, lease_until, attempt, stage, slot, infra_retry, created_at_ms)
     values (?, ?, 'intent', null, null, ?, ?, ?, ?, ?)`,
    round.id,
    round.cardId,
    round.attempt,
    round.stage,
    round.slot,
    round.infraRetry,
    round.nowMs,
  );
  const created = roundRow(q, round.id);
  if (created === null) throw new Error(`round ${round.id} was not stored`);
  return created;
};

export const setRoundState = (q: Querier, id: string, state: ExecState): boolean =>
  q.run("update rounds set state = ? where id = ?", state, id) === 1;

export const turnRow = (q: Querier, id: string): TurnRow | null =>
  q.get<TurnRow>(`select ${TURN} from turns where id = ?`, id);

export const turnByKey = (q: Querier, dispatchKey: string): TurnRow | null =>
  q.get<TurnRow>(`select ${TURN} from turns where dispatch_key = ?`, dispatchKey);

/** The intent row, before the spawn; a second dispatch of the same key adopts it. */
export const insertTurnIntent = (
  q: Querier,
  turn: {
    id: string;
    roundId: string;
    dispatchKey: string;
    stage: Stage;
    candidate: string;
    infraRetry: number;
    sandbox: string;
    nowMs: number;
  },
): { row: TurnRow; created: boolean } => {
  const created =
    q.run(
      `insert into turns (id, round_id, dispatch_key, state, result_json, created_at_ms, stage, candidate, infra_retry, sandbox)
       values (?, ?, ?, 'intent', null, ?, ?, ?, ?, ?) on conflict(dispatch_key) do nothing`,
      turn.id,
      turn.roundId,
      turn.dispatchKey,
      turn.nowMs,
      turn.stage,
      turn.candidate,
      turn.infraRetry,
      turn.sandbox,
    ) === 1;
  const row = turnByKey(q, turn.dispatchKey);
  if (row === null) throw new Error(`turn ${turn.dispatchKey} was not stored`);
  return { row, created };
};

export const setTurnState = (q: Querier, id: string, state: ExecState): boolean =>
  q.run("update turns set state = ? where id = ?", state, id) === 1;

/** The identity row after the spawn: never part of the dispatch transaction (C1). */
export const setTurnIdentity = (q: Querier, id: string, pid: number, identity: string): boolean =>
  q.run("update turns set pid = ?, identity = ? where id = ?", pid, identity, id) === 1;

export const finishTurn = (
  q: Querier,
  id: string,
  state: ExecState,
  resultStatus: string | null,
  resultJson: string | null,
): boolean =>
  q.run(
    "update turns set state = ?, result_status = ?, result_json = ? where id = ?",
    state,
    resultStatus,
    resultJson,
    id,
  ) === 1;

export const appendEvent = (
  q: Querier,
  cardId: string,
  kind: FlowEventKind,
  atMs: number,
): number => {
  q.run("insert into events (card_id, kind, at_ms) values (?, ?, ?)", cardId, kind, atMs);
  const row = q.get<{ seq: number }>("select last_insert_rowid() as seq");
  if (row === null) throw new Error("the event cursor was not read");
  return row.seq;
};

export const eventsSince = (
  q: Querier,
  cursor: number,
): { seq: number; card_id: string; kind: FlowEventKind; at_ms: number }[] =>
  q.all("select seq, card_id, kind, at_ms from events where seq > ? order by seq asc", cursor);

export const enqueueOutbox = (
  q: Querier,
  op: { id: string; kind: string; payload: string; nowMs: number },
): boolean =>
  q.run(
    "insert into outbox (id, kind, payload, created_at_ms, sent_at_ms) values (?, ?, ?, ?, null) on conflict(id) do nothing",
    op.id,
    op.kind,
    op.payload,
    op.nowMs,
  ) === 1;

export const pendingOutbox = (q: Querier): OutboxRow[] =>
  q.all<OutboxRow>(
    "select id, kind, payload, created_at_ms, sent_at_ms from outbox where sent_at_ms is null order by created_at_ms asc, id asc",
  );

export const markOutboxSent = (q: Querier, id: string, nowMs: number): boolean =>
  q.run("update outbox set sent_at_ms = ? where id = ? and sent_at_ms is null", nowMs, id) === 1;

export const requestRow = (q: Querier, id: string): RequestRow | null =>
  q.get<RequestRow>(
    "select id, kind, payload, result, applied_at_ms, created_at_ms from requests where id = ?",
    id,
  );

/** The first application wins; a duplicate id returns the stored result and never re-runs the handler (C7). */
export const applyRequest = (
  q: Querier,
  request: { id: string; kind: string; payload: string; result: string; nowMs: number },
): { applied: boolean; row: RequestRow } => {
  const created =
    q.run(
      `insert into requests (id, kind, payload, result, applied_at_ms, created_at_ms)
       values (?, ?, ?, ?, ?, ?) on conflict(id) do nothing`,
      request.id,
      request.kind,
      request.payload,
      request.result,
      request.nowMs,
      request.nowMs,
    ) === 1;
  const row = requestRow(q, request.id);
  if (row === null) throw new Error(`request ${request.id} was not stored`);
  return { applied: created, row };
};
