import { markOutboxSent, pendingOutbox } from "../store/rows.ts";
import type { LoopContext } from "./context.ts";
import { ReconcileError } from "./errors.ts";

type Publish = { repo: string; baseSha: string; branch: string; head: string };

/**
 * Sends the pending outbox operations in their stored order, marking each sent in its own transaction. A failure
 * leaves the operation unsent for the next tick; the operation id makes the retry idempotent.
 */
export async function flush(ctx: LoopContext): Promise<void> {
  const ops = ctx.store.tx(() => pendingOutbox(ctx.store.q));
  for (const op of ops) {
    if (op.kind !== "branch.publish")
      throw new ReconcileError(`the outbox holds an unknown kind ${op.kind}`, "contract");
    let payload: Publish;
    try {
      payload = JSON.parse(op.payload) as Publish;
    } catch (error) {
      throw new ReconcileError(`outbox ${op.id} carries invalid JSON`, "contract", {
        cause: error,
      });
    }
    await ctx.forge.publish(payload);
    ctx.store.tx(() => markOutboxSent(ctx.store.q, op.id, ctx.clock.now()));
  }
}
