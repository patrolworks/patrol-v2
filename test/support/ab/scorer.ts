/**
 * The blind scorer of the A5 A/B (test-only).
 *
 * It receives **records** — one per call, with the case it ran and the reviewer's raw answer — and answers, per arm,
 * the recall over the defect cases, the false-positive rate over the control, and the tokens spent. The rules that
 * keep it honest are the review's R1–R3:
 *
 * - the label is **opaque** (`A`/`B`); the mapping to the arms lives in the run's manifest, and the scorer never sees
 *   it, so it cannot prefer a candidate;
 * - the answer is **parsed as a `scoreResult` by the kernel's parser**, the contract being the source of truth: a
 *   malformed answer is an **invalid call**, and it invalidates the arm;
 * - a **hit** is a parsed `blocking` or `major` finding whose `location` falls inside the case's `target`; free text
 *   never counts. A **false positive** is a `blocking` or `major` finding on the control;
 * - the **leak** rule reads free text only (a summary, an evidence line, a finding summary) and applies to **both**
 *   labels; a leak **invalidates the arm**, it never drops the record — a shorter denominator could raise recall.
 */
import {
  ContractError,
  parseResult,
  type ReviewRules,
  type ScoreFinding,
  sha256Hex,
  type TaskEnvelope,
} from "@patrolworks/kernel";
import { redactText } from "@patrolworks/platform";
import type { AbCase } from "./cases.ts";

/** The closed set of typed causes a call can be invalid for: the kernel parser's own codes, plus capture and rules. */
export type InvalidCauseCode =
  | "missing-or-empty"
  | "size"
  | "syntax"
  | "schema"
  | "identity"
  | "inputs"
  | "leak"
  | "unknown-case"
  | "unknown";

export type InvalidCause = { code: InvalidCauseCode; message: string };

/** One invalid call as the report publishes it: where it ran, the typed cause, and a fingerprint of the answer. */
export type CallDiagnostic = {
  label: string;
  caseId: string;
  code: InvalidCauseCode;
  /** One safe line: secrets masked and machine paths replaced before it can reach the report. */
  message: string;
  /** UTF-8 size of the captured answer; 0 when nothing arrived. */
  bytes: number;
  /** sha256 of the captured answer; null when nothing arrived. */
  sha256: string | null;
};

export type CallRecord = {
  /** Opaque: `A` or `B`, never "baseline" or "candidate". */
  label: string;
  caseId: string;
  /** The reviewer's raw answer: the result JSON the kernel parses. */
  answer: string;
  /** The task envelope the call ran under; the parser checks the answer's identity against it. */
  task: TaskEnvelope;
  tokens: number;
  /** Set by the runner when the result file was absent or unreadable: the answer is empty and that is why. */
  missing?: boolean;
};

export type ScoredCall = CallRecord & {
  /** A blocking or major finding located inside the case's target. */
  found: boolean;
  /** A blocking or major finding on the control. */
  falsePositive: boolean;
  /** Why the call could not be measured (a malformed answer, a leaked text, an unknown case). */
  invalid: string | null;
  /** The typed cause behind `invalid`, or null when the call counted. */
  cause: InvalidCause | null;
};

export type ArmScore = {
  label: string;
  calls: number;
  tokens: number;
  /** Worse than a number: a leak or a malformed answer makes the arm unscorable, never a shorter denominator. */
  invalid: string | null;
  /** Null when the arm is invalid. */
  recall: number | null;
  /** Null when the arm is invalid. */
  falsePositiveRate: number | null;
  scored: readonly ScoredCall[];
  /** One entry per invalid call of the arm, in record order. */
  diagnostics: readonly CallDiagnostic[];
};

export type Scored = { arms: readonly ArmScore[] };

// Only what reveals the arm leaks: its name or the harness's own message. "candidate" and "rubric" are the task's
// vocabulary (the envelope's slot and the file the reviewer is told to read), so they never invalidate a record.
export const LEAK = /\b(baseline|reviewer-baseline|reviewer-candidate|system message)\b/i;

const MAX_MESSAGE = 240;

/**
 * A parser message can echo a value from the answer (an unknown category, a wrong key). Before it enters the report it
 * is flattened to one line, its secrets are masked by the family policy, every machine path is replaced whole, and its
 * size is bounded: the report never carries a machine path or a secret (the runbook's publishable-report rule).
 */
export function safeMessage(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const masked = redactText(flat).replace(
    /(^|[\s"'`([=:,])(?:~\/|[A-Za-z]:\\|\/)[^\s"'`),;\]]*/g,
    "$1[path]",
  );
  return masked.length <= MAX_MESSAGE ? masked : `${masked.slice(0, MAX_MESSAGE)}…`;
}

const fingerprint = (answer: string): { bytes: number; sha256: string | null } => {
  const bytes = new TextEncoder().encode(answer);
  return { bytes: bytes.length, sha256: bytes.length === 0 ? null : sha256Hex(bytes) };
};

/** The parser's own code and a safe message; anything that is not a `ContractError` stays a typed unknown. */
const parseCause = (error: unknown): InvalidCause =>
  error instanceof ContractError
    ? { code: error.code, message: safeMessage(error.message) }
    : { code: "unknown", message: "the result parser failed" };

/** The one-line `invalid` text kept for the arm and the scored call: detailed for a parse refusal, never bare. */
const invalidText = (record: CallRecord, cause: InvalidCause): string => {
  if (cause.code === "missing-or-empty")
    return record.missing === true
      ? `missing/empty result in ${record.caseId} (no result file)`
      : `missing/empty result in ${record.caseId}`;
  if (cause.code === "leak") return `leak in ${record.caseId}`;
  if (cause.code === "unknown-case") return `unknown case ${record.caseId}`;
  return `invalid scoreResult in ${record.caseId} (${cause.code}: ${cause.message})`;
};

/** The free text of a parsed result: the only fields the leak rule may read. */
const freeText = (result: ReturnType<typeof parseResult>): string => {
  if (result.status === "blocked") return result.prerequisite ?? "";
  const parts: string[] = [result.summary];
  if ("categories" in result) {
    for (const category of Object.values(result.categories)) parts.push(category.evidence);
    for (const finding of result.findings) parts.push(finding.summary);
  }
  return parts.join("\n");
};

/** `path:line` or `path:start-end`, normalized; null when the location is not a place. */
const located = (location: string | null): { file: string; line: number } | null => {
  if (location === null) return null;
  const match = /^(.+?):(\d+)(?:-(\d+))?$/.exec(location.trim());
  if (match === null) return null;
  const file = (match[1] ?? "").replace(/^\.\//, "");
  const line = Number(match[2]);
  return Number.isInteger(line) && line > 0 ? { file, line } : null;
};

const inTarget = (finding: ScoreFinding, target: AbCase["target"]): boolean => {
  if (target === undefined) return false;
  const place = located(finding.location);
  return (
    place !== null &&
    place.file === target.file &&
    place.line >= target.lines[0] &&
    place.line <= target.lines[1]
  );
};

const isHit = (finding: ScoreFinding, target: AbCase["target"]): boolean =>
  (finding.severity === "blocking" || finding.severity === "major") && inTarget(finding, target);

const isFinding = (finding: ScoreFinding): boolean =>
  finding.severity === "blocking" || finding.severity === "major";

/**
 * Scores one arm. Every record is parsed: a malformed answer, a leaked free text or an unknown case makes the arm
 * invalid, and an invalid arm reports `null` rather than a recall over the records that happened to survive.
 */
export function scoreArm(
  label: string,
  cases: readonly AbCase[],
  records: readonly CallRecord[],
  rules: ReviewRules,
): ArmScore {
  const byId = new Map(cases.map((item) => [item.id, item]));
  const scored: ScoredCall[] = [];
  const diagnostics: CallDiagnostic[] = [];
  let invalid: string | null = null;
  const diagnose = (record: CallRecord, cause: InvalidCause): string => {
    const text = invalidText(record, cause);
    invalid ??= text;
    diagnostics.push({
      label: record.label,
      caseId: record.caseId,
      code: cause.code,
      message: cause.message,
      ...fingerprint(record.answer),
    });
    return text;
  };
  for (const record of records) {
    if (record.label !== label) continue;
    const item = byId.get(record.caseId);
    if (item === undefined) {
      const cause: InvalidCause = { code: "unknown-case", message: "unknown case" };
      const text = diagnose(record, cause);
      scored.push({ ...record, found: false, falsePositive: false, invalid: text, cause });
      continue;
    }
    let found = false;
    let falsePositive = false;
    let cause: InvalidCause | null = null;
    if (record.answer.trim() === "") {
      cause = {
        code: "missing-or-empty",
        message:
          record.missing === true
            ? "missing/empty result (no result file)"
            : "missing/empty result",
      };
    } else {
      try {
        const result = parseResult(record.answer, record.task, rules);
        if (LEAK.test(freeText(result))) {
          cause = { code: "leak", message: "leak rule fired on the answer's free text" };
        } else if (result.status === "scored") {
          if (item.clean === true) falsePositive = result.findings.some(isFinding);
          else found = result.findings.some((finding) => isHit(finding, item.target));
        }
      } catch (error) {
        cause = parseCause(error);
      }
    }
    const error = cause === null ? null : diagnose(record, cause);
    scored.push({ ...record, found, falsePositive, invalid: error, cause });
  }
  const defects = scored.filter((call) => byId.get(call.caseId)?.clean !== true);
  const controls = scored.filter((call) => byId.get(call.caseId)?.clean === true);
  return {
    label,
    calls: scored.length,
    tokens: scored.reduce((sum, call) => sum + call.tokens, 0),
    invalid,
    recall:
      invalid !== null || defects.length === 0
        ? null
        : defects.filter((call) => call.found).length / defects.length,
    falsePositiveRate:
      invalid !== null || controls.length === 0
        ? null
        : controls.filter((call) => call.falsePositive).length / controls.length,
    scored,
    diagnostics,
  };
}

/**
 * Scores every record. The arms are the labels of the run, sorted, so swapping the manifest's mapping swaps the numbers
 * and nothing else; an arm with any invalid call is invalid as a whole.
 */
export function score(
  cases: readonly AbCase[],
  records: readonly CallRecord[],
  rules: ReviewRules,
): Scored {
  const labels = [...new Set(records.map((record) => record.label))].sort();
  return { arms: labels.map((label) => scoreArm(label, cases, records, rules)) };
}

/** The budget the runner enforces: the calls one pass may spend, named once. */
export const CALL_BUDGET = 60;

/** Ids in the model-facing material (fixtures and answers), which the harness must keep clean. */
export function leakedIds(text: string): string[] {
  return [...text.matchAll(/\b[MN]\d+\b/g)].map((match) => match[0]);
}
