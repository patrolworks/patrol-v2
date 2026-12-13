import {
  decide,
  type ExecState,
  isReview,
  type Outcome,
  planGates,
  type Rules,
  requirementIds,
  type ScoreResult,
  type Stage,
  type StageResult,
  specGates,
} from "@patrolworks/kernel";
import type { CardState } from "../board.ts";
import type { TurnRow } from "../store/rows.ts";
import type { LoopContext } from "./context.ts";

export type DecisionResult = {
  exec: ExecState;
  cardState: CardState;
  stage: Stage;
  attempt: number;
  reason: string | null;
  publish: { repo: string; baseSha: string; branch: string; head: string } | null;
};

/** The pure outcome of one validated result; the kernel `decide` is the only transition source. */
export function outcomeOf(stage: Stage, result: StageResult | null, error: string | null): Outcome {
  if (error !== null) return { kind: "StepBlocked", reason: error };
  if (result === null) return { kind: "StepBlocked", reason: "the turn produced no result" };
  if (result.status === "blocked")
    return { kind: "StepBlocked", reason: result.prerequisite ?? "the step is blocked" };
  if (isReview(stage)) {
    const score = result as ScoreResult;
    const everyCategoryAtTheBar = Object.values(score.categories).every(
      (category) => category.score >= 4,
    );
    const blocking = score.findings.some((finding) => finding.severity === "blocking");
    return everyCategoryAtTheBar && !blocking
      ? { kind: "ReviewApproved" }
      : { kind: "ChangesRequested" };
  }
  return { kind: "ProducerSucceeded" };
}

/** The spec or plan gate a producer result must pass before the decision accepts it. */
export function gateFailure(
  ctx: LoopContext,
  stage: Stage,
  result: StageResult,
  files: Readonly<Record<string, string>>,
): string | null {
  if (result.status !== "succeeded") return null;
  const failed = (results: { passed: boolean; detail: string; id: string }[]): string | null => {
    const bad = results.filter((gate) => !gate.passed);
    return bad.length === 0 ? null : bad.map((gate) => `${gate.id}: ${gate.detail}`).join("; ");
  };
  if (stage === "spec") return failed(specGates(files["spec.md"] ?? "", ctx.gatePolicy));
  if (stage === "plan") {
    const spec = files["spec.md"] ?? "";
    if (requirementIds(spec).length === 0)
      return "the plan gate needs a spec with at least one R-id";
    return failed(planGates(files["plan.md"] ?? "", spec, ctx.gatePolicy));
  }
  return null;
}

/** Maps the kernel decision to the card state and the next dispatch; the retry is the attempt. */
export function decideTurn(
  stage: Stage,
  attempt: number,
  outcome: Outcome,
  rules: Rules,
): DecisionResult {
  const decision = decide({ stage, attempt }, outcome, rules);
  switch (decision.kind) {
    case "Dispatch":
      return {
        exec: "accepted",
        reason: null,
        cardState: "dispatch",
        stage: decision.stage,
        attempt: decision.attempt,
        publish: null,
      };
    case "AwaitCi":
      return {
        exec: "accepted",
        reason: null,
        cardState: "awaiting_ci",
        stage,
        attempt,
        publish: null,
      };
    case "AwaitApproval":
      return {
        exec: "accepted",
        reason: null,
        cardState: "awaiting_approval",
        stage,
        attempt,
        publish: null,
      };
    case "MarkReady":
      return { exec: "accepted", reason: null, cardState: "ready", stage, attempt, publish: null };
    case "Done":
      return { exec: "accepted", reason: null, cardState: "done", stage, attempt, publish: null };
    case "RecordViolation":
      return {
        exec: "accepted",
        cardState: "blocked",
        stage,
        attempt,
        reason: decision.reason,
        publish: null,
      };
    case "Block":
      return {
        exec: "accepted",
        cardState: "blocked",
        stage,
        attempt,
        reason: decision.reason,
        publish: null,
      };
  }
}

/** A stored result was validated when it was admitted; re-deciding it is idempotent, never a second run. */
export function resultFromRow(row: TurnRow): StageResult | null {
  if (row.result_json === null) return null;
  try {
    return JSON.parse(row.result_json) as StageResult;
  } catch {
    return null;
  }
}
