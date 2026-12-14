/**
 * The blind scorer of the A5 A/B (test-only).
 *
 * It receives **records** — one per call, already stripped of anything that names the arm — and answers, per arm, the
 * recall over the defect cases, the false-positive rate over the controls, and the tokens spent. Two rules keep it
 * blind and honest:
 *
 * - the record carries an **opaque label** (`A`/`B`); the mapping from label to arm lives in the run's manifest and the
 *   scorer never sees it, so it cannot prefer the candidate;
 * - a record whose text names an arm, a prompt or a rubric is **refused**, not scored: a scorer that can read the answer
 *   is not a scorer (class 2).
 */
import type { AbCase } from "./cases.ts";

export type CallRecord = {
  /** Opaque: `A` or `B`, never "baseline" or "candidate". */
  label: string;
  caseId: string;
  /** What the reviewer answered, as text. */
  answer: string;
  tokens: number;
};

export type ScoredCall = CallRecord & { found: boolean; falsePositive: boolean };

export type ArmScore = {
  label: string;
  calls: number;
  tokens: number;
  /** Defect cases the reviewer named, over the defect cases run. */
  recall: number;
  /** Control cases where the reviewer invented a finding, over the control cases run. */
  falsePositiveRate: number;
  scored: readonly ScoredCall[];
};

export type Scored = { arms: readonly ArmScore[]; refused: readonly string[] };

// "prompt" is legitimate: one of the defects *is* about the stage prompt. An arm, a rubric or a system message is not.
const LEAK = /\b(baseline|candidate|rubric|system message)\b/i;

/** True when the record is a legitimate blind record; false when it names the machinery. */
export function isBlind(record: CallRecord): boolean {
  return record.label === "A" || (record.label === "B" && !LEAK.test(record.answer));
}

/**
 * Scores one arm's records. A defect case counts as found when the answer contains the case's `mustName`; a control
 * counts as a false positive when the answer reports any finding at all (the case has nothing to find).
 */
export function scoreArm(
  label: string,
  cases: readonly AbCase[],
  records: readonly CallRecord[],
): ArmScore {
  const byId = new Map(cases.map((item) => [item.id, item]));
  const scored: ScoredCall[] = [];
  for (const record of records) {
    if (record.label !== label) continue;
    const item = byId.get(record.caseId);
    if (item === undefined) continue;
    const named =
      item.mustName !== "" && record.answer.toLowerCase().includes(item.mustName.toLowerCase());
    const invented = item.control === true && record.answer.trim() !== "";
    scored.push({ ...record, found: named, falsePositive: invented });
  }
  const defects = scored.filter((call) => byId.get(call.caseId)?.control !== true);
  const controls = scored.filter((call) => byId.get(call.caseId)?.control === true);
  return {
    label,
    calls: scored.length,
    tokens: scored.reduce((sum, call) => sum + call.tokens, 0),
    recall: defects.length === 0 ? 0 : defects.filter((call) => call.found).length / defects.length,
    falsePositiveRate:
      controls.length === 0
        ? 0
        : controls.filter((call) => call.falsePositive).length / controls.length,
    scored,
  };
}

/** Scores every record, refusing the ones that are not blind; the order of the arms never changes a number. */
export function score(cases: readonly AbCase[], records: readonly CallRecord[]): Scored {
  const refused = records.filter((record) => !isBlind(record)).map((record) => record.caseId);
  const blind = records.filter((record) => isBlind(record));
  const labels = [...new Set(blind.map((record) => record.label))].sort();
  return { arms: labels.map((label) => scoreArm(label, cases, blind)), refused };
}

/** The budget the runner enforces: the calls one pass may spend, named once. */
export const CALL_BUDGET = 60;

/** The ids the harness keeps to itself: a metric or note id must never reach a fixture, a prompt or an answer. */
export const ID = /\b[ MN]\d+\b/;

/** Ids in the model-facing material (fixtures and answers), which the harness must keep clean. */
export function leakedIds(text: string): string[] {
  return [...text.matchAll(/\b[MN]\d+\b/g)].map((match) => match[0]);
}
