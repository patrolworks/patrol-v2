import { causeFor, type FailureCause, type Problem, problemSchema } from "@patrolworks/kernel";
import type { Querier } from "./db.ts";

/**
 * Recording runs **inside the caller's transaction**: it takes the caller's `Querier`, inserts, and answers the cause and
 * whether the occurrence was **new** or a **replay**, so a caller (A3's improvement card) can act in the same
 * transaction and only when `cause === "not_delivered" && outcome === "new"`. It is **idempotent by `replay_key`** — the
 * lookup is the guard and the database's `unique` on `replay_key` is the backstop, so a caller that skipped the
 * transaction cannot leave two rows for one occurrence — and a
 * **distinct** repeat of a class is what becomes `not_delivered` (A2):
 *
 * 1. the first occurrence of a class is recorded with the cause it was seen with (`absent` by default);
 * 2. a repeat with a different `replay_key` for a class already recorded is recorded as `not_delivered` — the flow met
 *    the defect it said it fixed;
 * 3. a replay (the same `replay_key`) inserts nothing and answers the row already there.
 */
export type Recorded = {
  problem: Problem;
  /** The cause the row carries, so a caller can act on it without re-reading. */
  cause: FailureCause;
  /** `new` for an occurrence that was just recorded, `replay` for one the store already had. */
  outcome: "new" | "replay";
};

export type RecordProblem = {
  failure_class: string;
  cause?: FailureCause;
  card_id: string;
  sha: string | null;
  source: string;
  replay_key: string;
  occurred_at: string;
};

/** The row, parsed by the contract, so a stored problem and a fresh one are the same shape. */
type Row = {
  failure_class: string;
  cause: string;
  card_id: string;
  sha: string | null;
  source: string;
  replay_key: string;
  occurred_at: string;
};

const toProblem = (row: Row): Problem =>
  problemSchema.parse({
    schema_version: 1,
    failure_class: row.failure_class,
    cause: row.cause,
    card_id: row.card_id,
    sha: row.sha,
    source: row.source,
    replay_key: row.replay_key,
    occurred_at: row.occurred_at,
  }) as Problem;

/**
 * Records one occurrence in the caller's transaction. The write is guarded twice: the lookup here answers the row a
 * replay already has, and the `unique` index on `replay_key` refuses a second row for a caller that skipped the
 * transaction. The lookup is the guard; the index is the backstop, not the other way round.
 */
export function recordProblem(q: Querier, input: RecordProblem): Recorded {
  // The input is parsed against the contract **before any query**: an invalid occurrence throws nothing into the table and
  // cannot poison its `replay_key` (class 13).
  problemSchema.parse({
    schema_version: 1,
    failure_class: input.failure_class,
    cause: input.cause ?? "absent",
    card_id: input.card_id,
    sha: input.sha,
    source: input.source,
    replay_key: input.replay_key,
    occurred_at: input.occurred_at,
  });
  const existing = q.get<Row>("select * from problems where replay_key = ?", input.replay_key);
  if (existing !== null)
    return {
      problem: toProblem(existing),
      cause: existing.cause as FailureCause,
      outcome: "replay",
    };

  const first = q.get<{ cause: string }>(
    "select cause from problems where failure_class = ? order by id limit 1",
    input.failure_class,
  );
  // The first occurrence keeps the cause it was seen with; a distinct repeat is the defect the flow said it fixed.
  const cause = first === null ? (input.cause ?? "absent") : causeFor(first.cause as FailureCause);
  q.run(
    "insert into problems (failure_class, cause, card_id, sha, source, replay_key, occurred_at) values (?, ?, ?, ?, ?, ?, ?)",
    input.failure_class,
    cause,
    input.card_id,
    input.sha,
    input.source,
    input.replay_key,
    input.occurred_at,
  );
  const row = q.get<Row>("select * from problems where replay_key = ?", input.replay_key);
  if (row === null) throw new Error("the problem could not be read back after its insert");
  return { problem: toProblem(row), cause, outcome: "new" };
}

/** Every problem of a class, in the order they were met; the second one is the `not_delivered` repeat. */
export function problemsOfClass(q: Querier, failureClass: string): Problem[] {
  return q
    .all<Row>("select * from problems where failure_class = ? order by id", failureClass)
    .map(toProblem);
}
