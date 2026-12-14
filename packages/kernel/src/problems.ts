import { z } from "zod";

/**
 * A `problem`: the structured record of one failure the flow met (A2, ADR 0001 `contract/problems`).
 *
 * The record is closed and small on purpose. `failure_class` is the class from the standards, `cause` says what kind of
 * failure it was, and `replay_key` is what makes recording idempotent: replaying the same occurrence adds nothing, and
 * only a **distinct** repeat of a class is what turns into `not_delivered` (the second occurrence of a defect the flow
 * said it fixed).
 */
export const FAILURE_CAUSES = ["absent", "weak", "not_delivered", "violated"] as const;
export type FailureCause = (typeof FAILURE_CAUSES)[number];

export const problemSchema = z.strictObject({
  schema_version: z.literal(1),
  /** The class from docs/standards/failure-classes.md, by number, as text (`21`). */
  failure_class: z.string().regex(/^[0-9]{1,2}$/),
  cause: z.enum(FAILURE_CAUSES),
  /** The card the failure happened on, and the commit it was seen at. */
  card_id: z.string().min(1),
  sha: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .nullable(),
  /** Where the failure was seen: a stage, a gate or a job name. */
  source: z.string().min(1),
  /**
   * The identity of this occurrence. Equal keys are the same occurrence (a replay) and add nothing; different keys for
   * the same class are a distinct repeat.
   */
  replay_key: z.string().min(1),
  occurred_at: z.string().datetime(),
});

export type Problem = z.infer<typeof problemSchema>;

/**
 * The cause a new record carries: the first occurrence keeps the cause it was seen with, and a **distinct** repeat of a
 * class whose first occurrence was recorded becomes `not_delivered` — the flow promised a fix and met the defect again.
 */
export function causeFor(first: FailureCause | null): FailureCause {
  return first === null ? "absent" : "not_delivered";
}

export const problemsSchemaFile = "problems.schema.json";
