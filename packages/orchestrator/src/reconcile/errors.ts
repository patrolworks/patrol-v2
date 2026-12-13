export type ReconcileCode = "empty-brief" | "order" | "contract" | "lease" | "uncertain" | "repo";

/** A typed loop refusal; the card is blocked with the code and the message, never a silent fallback (class 13). */
export class ReconcileError extends Error {
  constructor(
    message: string,
    readonly code: ReconcileCode,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "ReconcileError";
  }
}
