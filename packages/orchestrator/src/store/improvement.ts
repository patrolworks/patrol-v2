import { type ImprovementCard, improvementCardSchema } from "@patrolworks/kernel";
import type { Querier } from "./db.ts";
import { type Recorded, type RecordProblem, recordProblem } from "./problems.ts";

export type Enqueued = { card: ImprovementCard; created: boolean };

type Row = {
  id: string;
  failure_class: string;
  first_problem_id: string;
  status: string;
  created_at_ms: number;
};

const toCard = (row: Row): ImprovementCard =>
  improvementCardSchema.parse({
    schema_version: 1,
    id: row.id,
    failure_class: row.failure_class,
    first_problem_id: row.first_problem_id,
    status: row.status,
    created_at_ms: row.created_at_ms,
  }) as ImprovementCard;

/**
 * Enqueues the stub for one `not_delivered` occurrence, in the caller's transaction. The unique index on
 * `(failure_class) where status = 'queued'` is what makes a second delivery a no-op: the insert is
 * `on conflict do nothing`, so a duplicated trigger adds no card, and the row read back is the one already queued.
 */
export function enqueueImprovement(
  q: Querier,
  input: {
    problemId: string;
    failureClass: string;
    firstProblemId: string;
    createdAtMs: number;
  },
): Enqueued {
  // The card is parsed against the contract before any query, so an invalid enqueue leaves no row behind and cannot
  // poison the listing for every later reader (A2's R2, applied here).
  improvementCardSchema.parse({
    schema_version: 1,
    id: input.problemId,
    failure_class: input.failureClass,
    first_problem_id: input.firstProblemId,
    status: "queued",
    created_at_ms: input.createdAtMs,
  });
  const before = q.get<Row>(
    "select * from improvement_cards where failure_class = ? and status = 'queued'",
    input.failureClass,
  );
  if (before !== null) return { card: toCard(before), created: false };
  q.run(
    "insert into improvement_cards (id, failure_class, first_problem_id, status, created_at_ms) values (?, ?, ?, 'queued', ?) on conflict do nothing",
    input.problemId,
    input.failureClass,
    input.firstProblemId,
    input.createdAtMs,
  );
  const row = q.get<Row>("select * from improvement_cards where id = ?", input.problemId);
  const queued =
    row ??
    q.get<Row>(
      "select * from improvement_cards where failure_class = ? and status = 'queued'",
      input.failureClass,
    );
  if (queued === null) throw new Error("the improvement card could not be read back");
  return { card: toCard(queued), created: row !== null };
}

/** Every card the queue holds, oldest first; the demo and the tests read this. */
export function improvementCards(q: Querier): ImprovementCard[] {
  return q.all<Row>("select * from improvement_cards order by created_at_ms, id").map(toCard);
}

/**
 * A2's occurrence and A3's card in **one** caller transaction: the occurrence is recorded, and the stub is enqueued only
 * when it is a **distinct repeat** (`not_delivered`) that is **new**. A replay adds neither a row nor a card, and a fault
 * between the two statements rolls both back because the caller owns the transaction.
 */
export function recordOccurrence(
  q: Querier,
  input: RecordProblem,
): Recorded & { card: ImprovementCard | null } {
  const recorded = recordProblem(q, input);
  if (recorded.cause !== "not_delivered" || recorded.outcome !== "new")
    return { ...recorded, card: null };
  // A2's contract identifies an occurrence by its `replay_key` (unique, and the thing its own rule is keyed on), so the
  // card names that, not a row number the contract does not expose.
  const first = q.get<{ replay_key: string }>(
    "select replay_key from problems where failure_class = ? order by id limit 1",
    input.failure_class,
  );
  const enqueued = enqueueImprovement(q, {
    problemId: recorded.problem.replay_key,
    failureClass: input.failure_class,
    firstProblemId: first?.replay_key ?? recorded.problem.replay_key,
    createdAtMs: Date.parse(input.occurred_at),
  });
  return { ...recorded, card: enqueued.card };
}
