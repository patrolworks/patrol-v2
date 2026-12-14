import type { Stage } from "@patrolworks/kernel";

/** The CI verdict shape the kernel decides on. */
export type CiVerdict = "success" | "failure" | "pending" | "infra";

/** One published candidate branch; the local forge in F1d implements the same port over the bare repository. */
export type BranchRef = { branch: string; head: string };

export interface ForgePort {
  publish(input: {
    repo: string;
    baseSha: string;
    branch: string;
    head: string;
  }): Promise<BranchRef>;
}

/**
 * "This phase has no CI port." It is not a verdict: the loop must leave the card at `awaiting_ci` and stop, so the run
 * can record `ci: not-run` instead of a green nobody observed (F1d-real, #59 point 8).
 */
export class CiUnavailable extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "CiUnavailable";
  }
}

/** The CI verdict of one candidate; F1b2a's implementation is the deterministic fake. */
export interface CiPort {
  verdict(input: { cardId: string; stage: Stage; head: string | null }): Promise<CiVerdict>;
}
