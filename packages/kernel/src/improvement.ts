import { z } from "zod";

/**
 * The improvement card: a durable, local, queued **stub** that a `not_delivered` occurrence produces (A3).
 *
 * It is closed on purpose and carries no proposal: what to change is F3. Nothing consumes it in F2 — it is not an
 * outbox kind and nothing sends it.
 */
export const improvementCardSchema = z.strictObject({
  schema_version: z.literal(1),
  /** The `id` of the problem that triggered the card: the `not_delivered` occurrence. */
  id: z.string().min(1),
  /** The A2 class, byte-identical to the occurrence's. */
  failure_class: z.string().regex(/^[0-9]{1,2}$/),
  /** The class's first occurrence, so the card names the defect and the evidence of the repeat. */
  first_problem_id: z.string().min(1),
  status: z.literal("queued"),
  created_at_ms: z.int().min(0),
});

export type ImprovementCard = z.infer<typeof improvementCardSchema>;
