import type { FlowEventKind } from "../board.ts";
import type { Querier } from "../store/db.ts";
import { appendEvent } from "../store/rows.ts";

/** One place that writes the board events of a transition; the caller owns the transaction. */
export const record = (
  q: Querier,
  cardId: string,
  kinds: readonly FlowEventKind[],
  atMs: number,
): void => {
  for (const kind of kinds) appendEvent(q, cardId, kind, atMs);
};
