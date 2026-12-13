import type { Stage, TaskEnvelope } from "@patrolworks/kernel";

/** What one turn needs; the runtime decides how to isolate it (the F1b `local-worktree` implements this). */
export type TurnRequest = {
  cardId: string;
  roundId: string;
  stage: Stage;
  workspace: string;
  task: TaskEnvelope;
  env: Readonly<Record<string, string>>;
  deadlineMs: number;
};

export type TurnOutcome = "completed" | "failed" | "cancelled";

export type TurnResult = {
  status: TurnOutcome;
  reason: string;
  result?: unknown;
};

/** The turn runtime port: one turn in, one validated outcome out. It is not the container engine port. */
export interface TurnRuntime {
  run(request: TurnRequest, signal: AbortSignal): Promise<TurnResult>;
}
