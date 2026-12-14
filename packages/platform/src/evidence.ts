import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type EvidenceKind = "ci" | "run";

export type EvidenceConclusion = "success" | "failure" | "cancelled";

export type EvidenceJob = {
  name: string;
  os: string;
  arch: "x64" | "arm64";
  conclusion: EvidenceConclusion;
  started_at: string;
  finished_at: string;
  duration_ms: number;
};

/**
 * A gate's verdict. `not-run` says the gate did not run in this phase, and only F1's `ci` gate may say it: there is no
 * CI port before F4, and a run evidence file must never claim a `success` it did not observe (class 13).
 */
export type GateVerdict = "pass" | "fail" | "not-run";

/** The one gate that may be `not-run` in this phase. */
export const NOT_RUN_GATE = "ci";

export type EvidenceGate = { name: string; verdict: GateVerdict };

/** The check job's evidence: the v0 fields, the discriminator, the mode and the toolchain version. */
export type CiEvidence = {
  schema: 1;
  kind: "ci";
  mode: "ci";
  commit: string;
  bun: string;
  run_id: string;
  attempt: number;
  jobs: EvidenceJob[];
  tests: { pass: number; fail: number };
};

/** The local run's evidence: the F1d fields, fixed before the first writer (T15). */
export type RunEvidence = {
  schema: 1;
  kind: "run";
  mode: "local-trusted";
  runtime: "local-worktree";
  card_id: string;
  base_sha: string;
  head_sha: string;
  gates: EvidenceGate[];
  harness: { name: string; version: string };
  persona: { name: string; digest: string };
  started_at: string;
  finished_at: string;
  duration_ms: number;
};

export type Evidence = CiEvidence | RunEvidence;

const SHA = /^[0-9a-f]{40}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

export const JOB_KEYS = [
  "name",
  "os",
  "arch",
  "conclusion",
  "started_at",
  "finished_at",
  "duration_ms",
] as const;
export const CI_KEYS = [
  "schema",
  "kind",
  "mode",
  "commit",
  "bun",
  "run_id",
  "attempt",
  "jobs",
  "tests",
] as const;
export const RUN_KEYS = [
  "schema",
  "kind",
  "mode",
  "runtime",
  "card_id",
  "base_sha",
  "head_sha",
  "gates",
  "harness",
  "persona",
  "started_at",
  "finished_at",
  "duration_ms",
] as const;
export const GATE_KEYS = ["name", "verdict"] as const;
export const HARNESS_KEYS = ["name", "version"] as const;
export const PERSONA_KEYS = ["name", "digest"] as const;
export const TEST_KEYS = ["pass", "fail"] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const closed = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key)) && keys.every((key) => key in value);

const integer = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0;

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value !== "";

const iso = (value: unknown): value is string => typeof value === "string" && ISO.test(value);

function jobErrors(value: unknown, index: number): string[] {
  if (!isRecord(value)) return [`jobs[${index}] must be an object`];
  if (!closed(value, JOB_KEYS))
    return [`jobs[${index}] must contain exactly ${JOB_KEYS.join(", ")}`];
  const errors: string[] = [];
  if (!nonEmpty(value.name)) errors.push(`jobs[${index}].name is required`);
  if (!nonEmpty(value.os)) errors.push(`jobs[${index}].os is required`);
  if (value.arch !== "x64" && value.arch !== "arm64")
    errors.push(`jobs[${index}].arch must be x64 or arm64`);
  if (
    value.conclusion !== "success" &&
    value.conclusion !== "failure" &&
    value.conclusion !== "cancelled"
  )
    errors.push(`jobs[${index}].conclusion is invalid`);
  if (!iso(value.started_at)) errors.push(`jobs[${index}].started_at must be UTC ISO`);
  if (!iso(value.finished_at)) errors.push(`jobs[${index}].finished_at must be UTC ISO`);
  if (!integer(value.duration_ms))
    errors.push(`jobs[${index}].duration_ms must be a non-negative integer`);
  return errors;
}

function gateErrors(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) return ["gates must be a non-empty array"];
  const errors: string[] = [];
  value.forEach((gate, index) => {
    if (!isRecord(gate)) {
      errors.push(`gates[${index}] must be an object`);
      return;
    }
    if (!closed(gate, GATE_KEYS))
      errors.push(`gates[${index}] must contain exactly ${GATE_KEYS.join(", ")}`);
    if (!nonEmpty(gate.name)) errors.push(`gates[${index}].name is required`);
    if (gate.verdict !== "pass" && gate.verdict !== "fail" && gate.verdict !== "not-run")
      errors.push(`gates[${index}].verdict must be pass, fail or not-run`);
    if (gate.verdict === "not-run" && gate.name !== NOT_RUN_GATE)
      errors.push(
        `gates[${index}] may be not-run only for the ${NOT_RUN_GATE} gate, found '${gate.name}'`,
      );
  });
  return errors;
}

function objectErrors(
  value: unknown,
  path: string,
  keys: readonly string[],
  sha: boolean,
): string[] {
  if (!isRecord(value)) return [`${path} must be an object`];
  if (!closed(value, keys)) return [`${path} must contain exactly ${keys.join(", ")}`];
  const errors: string[] = [];
  if (!nonEmpty(value.name)) errors.push(`${path}.name is required`);
  const second = keys[1] as string;
  if (sha) {
    if (typeof value[second] !== "string" || !DIGEST.test(value[second] as string))
      errors.push(`${path}.${second} must be sha256:<64 hex>`);
  } else if (!nonEmpty(value[second])) errors.push(`${path}.${second} is required`);
  return errors;
}

function ciErrors(value: Record<string, unknown>): string[] {
  if (!closed(value, CI_KEYS)) return [`ci evidence must contain exactly ${CI_KEYS.join(", ")}`];
  const errors: string[] = [];
  if (value.schema !== 1) errors.push("schema must be 1");
  if (value.kind !== "ci") errors.push('kind must be "ci"');
  if (value.mode !== "ci") errors.push('mode must be "ci" for kind "ci"');
  if (typeof value.commit !== "string" || !SHA.test(value.commit))
    errors.push("commit must be a 40-hex SHA");
  if (!nonEmpty(value.bun)) errors.push("bun is required");
  if (!nonEmpty(value.run_id)) errors.push("run_id must be a non-empty string");
  if (!integer(value.attempt) || value.attempt < 1)
    errors.push("attempt must be a positive integer");
  if (!Array.isArray(value.jobs) || value.jobs.length === 0)
    errors.push("jobs must be a non-empty array");
  else
    value.jobs.forEach((job, index) => {
      errors.push(...jobErrors(job, index));
    });
  if (!isRecord(value.tests) || !closed(value.tests, TEST_KEYS)) {
    errors.push("tests must contain exactly pass, fail");
  } else {
    if (!integer(value.tests.pass)) errors.push("tests.pass must be a non-negative integer");
    if (!integer(value.tests.fail)) errors.push("tests.fail must be a non-negative integer");
    const successes =
      Array.isArray(value.jobs) &&
      value.jobs.some((job) => isRecord(job) && job.conclusion === "success");
    if (successes && integer(value.tests.pass) && integer(value.tests.fail)) {
      if (value.tests.pass === 0) errors.push("a successful job needs pass above 0");
      if (value.tests.fail > 0) errors.push("a successful job needs fail at 0");
    }
  }
  return errors;
}

function runErrors(value: Record<string, unknown>): string[] {
  if (!closed(value, RUN_KEYS)) return [`run evidence must contain exactly ${RUN_KEYS.join(", ")}`];
  const errors: string[] = [];
  if (value.schema !== 1) errors.push("schema must be 1");
  if (value.kind !== "run") errors.push('kind must be "run"');
  if (value.mode !== "local-trusted") errors.push('mode must be "local-trusted" for kind "run"');
  if (value.runtime !== "local-worktree") errors.push('runtime must be "local-worktree"');
  if (!nonEmpty(value.card_id)) errors.push("card_id is required");
  if (typeof value.base_sha !== "string" || !SHA.test(value.base_sha))
    errors.push("base_sha must be a 40-hex SHA");
  if (typeof value.head_sha !== "string" || !SHA.test(value.head_sha))
    errors.push("head_sha must be a 40-hex SHA");
  errors.push(...gateErrors(value.gates));
  errors.push(...objectErrors(value.harness, "harness", HARNESS_KEYS, false));
  errors.push(...objectErrors(value.persona, "persona", PERSONA_KEYS, true));
  if (!iso(value.started_at)) errors.push("started_at must be UTC ISO");
  if (!iso(value.finished_at)) errors.push("finished_at must be UTC ISO");
  if (!integer(value.duration_ms)) errors.push("duration_ms must be a non-negative integer");
  return errors;
}

/** Validates the closed v1 union; a discriminator or a field outside the kind's shape is an error. */
export function validateEvidence(value: unknown): string[] {
  if (!isRecord(value)) return ["root must be an object"];
  if (value.kind === "ci") return ciErrors(value);
  if (value.kind === "run") return runErrors(value);
  return ['kind must be "ci" or "run"'];
}

const required = (env: Record<string, string | undefined>, key: string): string => {
  const value = env[key];
  if (value === undefined || value === "") throw new Error(`missing ${key}`);
  return value;
};

/** Builds the CI evidence from the check job's environment; the run evidence has its own writer (F1b). */
export function evidenceFromEnv(env: Record<string, string | undefined>): CiEvidence {
  const evidence: CiEvidence = {
    schema: 1,
    kind: "ci",
    mode: "ci",
    commit: env.EVIDENCE_COMMIT ?? required(env, "GITHUB_SHA"),
    bun: Bun.version,
    run_id: required(env, "GITHUB_RUN_ID"),
    attempt: Number(required(env, "GITHUB_RUN_ATTEMPT")),
    jobs: [
      {
        name: required(env, "EVIDENCE_NAME"),
        os: required(env, "EVIDENCE_OS"),
        arch: required(env, "EVIDENCE_ARCH") as EvidenceJob["arch"],
        conclusion: required(env, "EVIDENCE_CONCLUSION") as EvidenceConclusion,
        started_at: required(env, "EVIDENCE_STARTED"),
        finished_at: required(env, "EVIDENCE_FINISHED"),
        duration_ms: Number(required(env, "EVIDENCE_DURATION_MS")),
      },
    ],
    tests: {
      pass: Number(required(env, "EVIDENCE_PASS")),
      fail: Number(required(env, "EVIDENCE_FAIL")),
    },
  };
  const errors = validateEvidence(evidence);
  if (errors.length > 0) throw new Error(errors.join("; "));
  return evidence;
}

/** What one real run's evidence needs; the caller knows the card, the SHAs, the gates and the persona. */
export type RunEvidenceInput = {
  cardId: string;
  baseSha: string;
  headSha: string;
  gates: readonly EvidenceGate[];
  harnessName: string;
  harnessVersion: string;
  personaName: string;
  personaDigest: string;
  startedAtMs: number;
  finishedAtMs: number;
};

export type BuildRunEvidence =
  | { kind: "ok"; evidence: RunEvidence }
  | { kind: "invalid"; errors: string[] };

export type WriteRunEvidence =
  | { kind: "ok" }
  | { kind: "invalid"; errors: string[] }
  | { kind: "failure"; reason: string };

/**
 * Builds one run-kind evidence object and proves it against the closed v1 schema before anything is written. It lives
 * here, in the product, because `patrol run` and the acceptance instrument must write the same artifact (#59, #42).
 */
export function buildRunEvidence(input: RunEvidenceInput): BuildRunEvidence {
  const iso = (ms: number): string => new Date(ms).toISOString();
  const evidence: RunEvidence = {
    schema: 1,
    kind: "run",
    mode: "local-trusted",
    runtime: "local-worktree",
    card_id: input.cardId,
    base_sha: input.baseSha,
    head_sha: input.headSha,
    gates: input.gates.map((gate) => ({ name: gate.name, verdict: gate.verdict })),
    harness: { name: input.harnessName, version: input.harnessVersion },
    persona: { name: input.personaName, digest: input.personaDigest },
    started_at: iso(input.startedAtMs),
    finished_at: iso(input.finishedAtMs),
    // The schema wants a non-negative integer; a monotonic clock reads a float, so the difference is rounded once.
    // The schema wants a non-negative integer; a monotonic clock reads a float, so the difference is rounded once.
    duration_ms: Math.max(0, Math.round(input.finishedAtMs - input.startedAtMs)),
  };
  const errors = validateEvidence(evidence);
  return errors.length === 0 ? { kind: "ok", evidence } : { kind: "invalid", errors };
}

/** Writes the evidence as curated JSON (0600): validated first, so an invalid object never reaches disk. */
export function writeRunEvidence(
  path: string,
  evidence: RunEvidence,
  nowMs?: number,
): WriteRunEvidence {
  void nowMs;
  const errors = validateEvidence(evidence);
  if (errors.length > 0) return { kind: "invalid", errors };
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
    return { kind: "ok" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "failure", reason: message };
  }
}
