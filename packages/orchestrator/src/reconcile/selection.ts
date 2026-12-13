import type { Slot } from "@patrolworks/kernel";
import type { CardRow } from "../store/rows.ts";
import { ReconcileError } from "./errors.ts";

/** F1 runs one candidate, slot A; F3 widens the selection and this function with it. */
export const candidateFor = (_card: CardRow): Slot => "A";

/** The slot must be the one F1 dispatches; anything else is a typed refusal, never a silent remap. */
export function selectSlot(slots: readonly Slot[]): Slot {
  const first = slots[0];
  if (first !== "A" || slots.length !== 1)
    throw new ReconcileError(`F1 dispatches slot A only, got ${slots.join(", ")}`, "contract");
  return first;
}
