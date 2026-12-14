/**
 * The A5 A/B runner (test support): the 60-call plan, the blind order, the per-case catch over the runs, and the
 * pre-registered decision.
 *
 * The runner does no I/O. It receives a **call port** — the operator's real harness in the report run, a fake in the
 * tests — and hands it one planned call at a time: the case, the run number, and the arm's persona. The scorer judges
 * the answers; this file only counts what the scorer found, per case, over the three runs, and compares the arms
 * against the threshold that was registered before the calls.
 */
import type { ReviewRules, TaskEnvelope } from "@patrolworks/kernel";
import { resultShape } from "@patrolworks/orchestrator";
import type { AbCase } from "./cases.ts";
import {
  blockDivergenceRefusal,
  contractRefusal,
  placeholderRefusal,
  resultShapeRefusal,
} from "./contract.ts";
import { type CallDiagnostic, type CallRecord, LEAK, type Scored, score } from "./scorer.ts";

/** One arm: the opaque label and the reviewer persona the harness runs. */
export type Arm = { label: string; name: string; digest: string; text: string };

export type PlannedCall = { label: string; caseId: string; case: AbCase; run: number };

export type CallResult = {
  answer: string;
  task: TaskEnvelope;
  tokens: number;
  /** The runner sets it when the result file was absent or unreadable: the failure reason says so. */
  missing?: boolean;
};

/** The one port: the operator's harness in the report run, a fake in the tests. */
export type CallPort = (call: PlannedCall, arm: Arm) => Promise<CallResult>;

/** Three runs per cell, two arms: the full harness is ten cases, the decision is five (see `decisionCases`). */
export const RUNS = 3;

/**
 * The promotion decision's case set (lead decision, 15/12): the four held-out cases and the clean control. The
 * learned five are the personas' own examples — memory, not evidence — and stay out of the decision.
 */
export function decisionCases(cases: readonly AbCase[]): AbCase[] {
  return cases.filter((item) => item.clean === true || item.group === "held-out");
}

/** The plan: every case, both arms, three runs, round-robin so a drift in the harness cannot favour one arm. */
export function plan(cases: readonly AbCase[], arms: readonly Arm[], runs = RUNS): PlannedCall[] {
  if (arms.length !== 2) throw new Error(`an A/B has two arms, not ${arms.length}`);
  const planned: PlannedCall[] = [];
  for (let run = 1; run <= runs; run += 1)
    for (const item of cases)
      for (const arm of arms) planned.push({ label: arm.label, caseId: item.id, case: item, run });
  return planned;
}

/** Runs the plan through the port; one record per call, in the order the plan made them. */
export async function run(
  planned: readonly PlannedCall[],
  arms: readonly Arm[],
  call: CallPort,
): Promise<CallRecord[]> {
  const byLabel = new Map(arms.map((arm) => [arm.label, arm]));
  const records: CallRecord[] = [];
  for (const item of planned) {
    const arm = byLabel.get(item.label);
    if (arm === undefined) throw new Error(`no arm ${item.label}`);
    const result = await call(item, arm);
    records.push({
      label: item.label,
      caseId: item.caseId,
      answer: result.answer,
      task: result.task,
      tokens: result.tokens,
      ...(result.missing === true ? { missing: true } : {}),
    });
  }
  return records;
}

export type Threshold = {
  /** How many more held-out cases arm B must catch than arm A. */
  margin: number;
  /** How many of the three runs a case must be caught in to count. */
  runs: number;
  /** The total token cap for one pass, both arms. */
  tokenCap: number;
};

/**
 * The threshold registered before the calls (brief A5): +2 held-out, each in 2 of 3 runs, no extra noise. The cap is
 * the measured pass (the invalid haiku run spent 163,414 tokens) with room to spare; a smaller cap cannot bind.
 */
export const MEASURED_PASS_TOKENS = 163_414;
export const THRESHOLD: Threshold = { margin: 2, runs: 2, tokenCap: 200_000 };

/**
 * The pre-flight the run must pass before it spends a call (lead decision): the cases carry their four producer
 * outputs, the leak rule does not fire on the prompts the run will stage, and the cap is above the measured pass. A
 * failed pre-flight is a typed refusal with zero calls, never a run that finds out mid-way.
 */
export type PreflightResult = { ok: true } | { ok: false; reason: string };

export type PreflightInput = {
  cases: readonly AbCase[];
  arms: readonly Arm[];
  threshold: Threshold;
  /** The strings the reviewer will read: the rubric document, the persona texts and every staged task. */
  prompts: readonly string[];
  inputsOf: (item: AbCase) => Readonly<Record<string, string>>;
  /** The review result shape the stage prompt carries; defaults to the adapter's own `resultShape`. */
  reviewShape?: string;
};

export function preflight(input: PreflightInput): PreflightResult {
  const shapeRefusal = resultShapeRefusal(input.reviewShape ?? resultShape("build-review"));
  if (shapeRefusal !== null) return { ok: false, reason: shapeRefusal };
  // Both arms read the same output contract: an arm without it would differ from the other for a reason that is not a
  // lesson, and the A5 round lost two calls to exactly that (frente 3).
  for (const arm of input.arms) {
    const refusal = contractRefusal(arm.label, arm.text);
    if (refusal !== null) return { ok: false, reason: refusal };
  }
  // The six-rule block is byte-identical in both arms, and their examples share one neutral candidate placeholder.
  const diverged = blockDivergenceRefusal(input.arms);
  if (diverged !== null) return { ok: false, reason: diverged };
  const placeholder = placeholderRefusal(input.arms);
  if (placeholder !== null) return { ok: false, reason: placeholder };
  // The model-facing material must not name the harness's own bookkeeping: "control" and "no defect" would tell a
  // reviewer which case has nothing to find.
  const BOOKKEEPING = /\b(control|no defect)\b/i;
  for (const item of input.cases) {
    const inputs = input.inputsOf(item);
    for (const name of ["brief", "spec", "plan", "patch", "build-report"]) {
      const text = inputs[name] ?? "";
      if (text.trim() === "")
        return { ok: false, reason: `the case ${item.id} has an empty ${name} input` };
      if (BOOKKEEPING.test(text))
        return {
          ok: false,
          reason: `the case ${item.id} names the harness's bookkeeping in its ${name}`,
        };
    }
  }
  for (const prompt of input.prompts)
    if (LEAK.test(prompt))
      return {
        ok: false,
        reason: "the leak rule fires on a prompt the run stages; it would invalidate an arm",
      };
  if (input.threshold.tokenCap < MEASURED_PASS_TOKENS)
    return {
      ok: false,
      reason: `the token cap ${input.threshold.tokenCap} is below the measured pass ${MEASURED_PASS_TOKENS}`,
    };
  return { ok: true };
}

export type CaseOutcome = {
  caseId: string;
  group: "learned" | "held-out" | "control";
  /** Per arm: how many of the runs were a hit, and for the control how many were a false positive. */
  arms: Record<string, { hits: number; runs: number }>;
};

export type ArmReport = {
  label: string;
  name: string;
  digest: string;
  calls: number;
  tokens: number;
  invalid: string | null;
  learned: number | null;
  heldOut: number | null;
  falsePositive: number | null;
};

/** The instrument that produced the report, recorded so a stored report names what wrote it. */
export type Instrument = {
  /** The repository commit the report script ran from; null when git could not name one. */
  head: string | null;
  /** The package version of the instrument. */
  version: string;
  /** UTC timestamp of the run (ISO 8601). */
  at: string;
};

export type AbReport = {
  cases: readonly string[];
  /** The learned cases left out of the decision: memory, recorded so the report says what it did not measure. */
  memory: readonly string[];
  /** The decision the lead registered, recorded in the report it governs. */
  note: string;
  /** The model both arms ran on: the registered threshold holds for the measured model, never another. */
  model: string;
  runs: number;
  calls: number;
  arms: readonly ArmReport[];
  /** One entry per invalid call, in both arms: the typed cause and the answer's size and sha256, never the raw text. */
  diagnostics: readonly CallDiagnostic[];
  outcomes: readonly CaseOutcome[];
  threshold: Threshold;
  /** What wrote the report: the instrument's commit, version and time. */
  instrument: Instrument;
  verdict: "promote" | "not-promote" | "invalid";
  reason: string;
};

const groupOf = (item: AbCase): CaseOutcome["group"] =>
  item.clean === true ? "control" : (item.group ?? "learned");

const caught = (hits: number, threshold: Threshold): boolean => hits >= threshold.runs;

/**
 * The decision, from the scorer's numbers and the registered threshold. An invalid arm decides nothing; B must catch
 * `margin` more held-out cases than A (each in `runs` of 3), invent no more false positives than A, and stay inside
 * the token cap.
 */
export function report(
  cases: readonly AbCase[],
  arms: readonly Arm[],
  records: readonly CallRecord[],
  rules: ReviewRules,
  threshold: Threshold = THRESHOLD,
  runs = RUNS,
  note = "",
  memory: readonly string[] = [],
  model = "",
  instrument: Instrument = { head: null, version: "", at: "" },
): AbReport {
  const scored: Scored = score(cases, records, rules);
  const diagnostics: readonly CallDiagnostic[] = scored.arms.flatMap((arm) => arm.diagnostics);
  const outcomes: CaseOutcome[] = [];
  for (const item of cases) {
    const perArm: CaseOutcome["arms"] = {};
    for (const arm of arms) {
      const calls = scored.arms
        .find((entry) => entry.label === arm.label)
        ?.scored.filter((call) => call.caseId === item.id);
      perArm[arm.label] = {
        hits: (calls ?? []).filter((call) =>
          groupOf(item) === "control" ? call.falsePositive : call.found,
        ).length,
        runs: calls?.length ?? 0,
      };
    }
    outcomes.push({ caseId: item.id, group: groupOf(item), arms: perArm });
  }
  const armReports: ArmReport[] = arms.map((arm) => {
    const entry = scored.arms.find((candidate) => candidate.label === arm.label);
    const outcome = (group: CaseOutcome["group"]): CaseOutcome[] =>
      outcomes.filter((item) => item.group === group);
    const rate = (group: CaseOutcome["group"]): number | null => {
      if (entry === undefined || entry.invalid !== null) return null;
      const items = outcome(group);
      if (items.length === 0) return null;
      return (
        items.filter((item) => caught(item.arms[arm.label]?.hits ?? 0, threshold)).length /
        items.length
      );
    };
    return {
      label: arm.label,
      name: arm.name,
      digest: arm.digest,
      calls: entry?.calls ?? 0,
      tokens: entry?.tokens ?? 0,
      invalid: entry === undefined ? "the arm has no calls" : entry.invalid,
      learned: rate("learned"),
      heldOut: rate("held-out"),
      falsePositive: rate("control"),
    };
  });
  const invalid = armReports.find((arm) => arm.invalid !== null);
  if (invalid !== undefined)
    return {
      cases: cases.map((item) => item.id),
      memory,
      note,
      model,
      runs,
      calls: records.length,
      arms: armReports,
      diagnostics,
      outcomes,
      threshold,
      instrument,
      verdict: "invalid",
      reason: `${invalid.label}: ${invalid.invalid ?? "unscorable"}`,
    };
  const [a, b] = armReports;
  if (a === undefined || b === undefined)
    return {
      cases: cases.map((item) => item.id),
      memory,
      note,
      model,
      runs,
      calls: records.length,
      arms: armReports,
      diagnostics,
      outcomes,
      threshold,
      instrument,
      verdict: "invalid",
      reason: "the report needs two arms",
    };
  const heldOut = outcomes.filter((item) => item.group === "held-out");
  const bCaught = heldOut.filter((item) => caught(item.arms[b.label]?.hits ?? 0, threshold)).length;
  const aCaught = heldOut.filter((item) => caught(item.arms[a.label]?.hits ?? 0, threshold)).length;
  const tokens = armReports.reduce((sum, arm) => sum + arm.tokens, 0);
  const fail = (reason: string): AbReport => ({
    cases: cases.map((item) => item.id),
    memory,
    note,
    model,
    runs,
    calls: records.length,
    arms: armReports,
    diagnostics,
    outcomes,
    threshold,
    instrument,
    verdict: "not-promote",
    reason,
  });
  if (bCaught - aCaught < threshold.margin)
    return fail(
      `B caught ${bCaught} held-out cases and A ${aCaught}: the margin is ${threshold.margin}`,
    );
  const noise = (arm: ArmReport): number =>
    outcomes
      .filter((item) => item.group === "control")
      .reduce((sum, item) => sum + (item.arms[arm.label]?.hits ?? 0), 0);
  if (noise(b) > noise(a)) return fail(`B made ${noise(b)} false positives and A ${noise(a)}`);
  if (tokens > threshold.tokenCap)
    return fail(`the pass spent ${tokens} tokens, above the cap of ${threshold.tokenCap}`);
  const expected = cases.length * arms.length * runs;
  if (records.length !== expected)
    return fail(`the pass made ${records.length} calls, not ${expected} (cases x arms x runs)`);
  return {
    cases: cases.map((item) => item.id),
    memory,
    note,
    model,
    runs,
    calls: records.length,
    arms: armReports,
    diagnostics,
    outcomes,
    threshold,
    instrument,
    verdict: "promote",
    reason: `B caught ${bCaught} held-out cases and A ${aCaught}; no extra noise; ${tokens} tokens`,
  };
}
