import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildRunEvidence,
  CI_KEYS,
  evidenceFromEnv,
  RUN_KEYS,
  validateEvidence,
} from "@patrolworks/platform";

const sha = (letter: string) => letter.repeat(40);
const job = {
  name: "check",
  os: "ubuntu-24.04",
  arch: "x64",
  conclusion: "success",
  started_at: "2026-12-13T00:00:00Z",
  finished_at: "2026-12-13T00:00:01Z",
  duration_ms: 1000,
};

const ci = {
  schema: 1,
  kind: "ci",
  mode: "ci",
  commit: sha("a"),
  bun: "1.4.0",
  run_id: "1",
  attempt: 1,
  jobs: [job],
  tests: { pass: 3, fail: 0 },
};

const run = {
  schema: 1,
  kind: "run",
  mode: "local-trusted",
  runtime: "local-worktree",
  card_id: "card-1",
  base_sha: sha("b"),
  head_sha: sha("c"),
  gates: [{ name: "spec", verdict: "pass" }],
  harness: { name: "claude", version: "1.2.3" },
  persona: { name: "developer", digest: `sha256:${"d".repeat(64)}` },
  started_at: "2026-12-13T00:00:00Z",
  finished_at: "2026-12-13T00:00:02Z",
  duration_ms: 2000,
};

test("both kinds of the v1 union validate", () => {
  expect(validateEvidence(ci)).toEqual([]);
  expect(validateEvidence(run)).toEqual([]);
});

test("each kind is closed and requires its fields (one proof per kind)", () => {
  expect(validateEvidence({ ...ci, stdout: "no" })).not.toEqual([]);
  expect(validateEvidence({ ...ci, bun: undefined })).not.toEqual([]);
  expect(validateEvidence({ ...run, extra: "no" })).not.toEqual([]);
  expect(validateEvidence({ ...run, persona: { name: "developer" } })).not.toEqual([]);
});

test("the mode must match the kind", () => {
  expect(validateEvidence({ ...ci, mode: "local-trusted" })).not.toEqual([]);
  expect(validateEvidence({ ...run, mode: "ci" })).not.toEqual([]);
  expect(validateEvidence({ ...ci, kind: "run" })).not.toEqual([]);
  expect(validateEvidence({ ...run, kind: "ci" })).not.toEqual([]);
});

test("the environment builder produces the closed CI evidence", () => {
  const evidence = evidenceFromEnv({
    GITHUB_SHA: sha("b"),
    EVIDENCE_COMMIT: sha("c"),
    GITHUB_RUN_ID: "1",
    GITHUB_RUN_ATTEMPT: "2",
    EVIDENCE_NAME: "check",
    EVIDENCE_OS: "ubuntu-24.04-arm",
    EVIDENCE_ARCH: "arm64",
    EVIDENCE_CONCLUSION: "success",
    EVIDENCE_STARTED: "2026-12-13T00:00:00Z",
    EVIDENCE_FINISHED: "2026-12-13T00:00:02Z",
    EVIDENCE_DURATION_MS: "2000",
    EVIDENCE_PASS: "5",
    EVIDENCE_FAIL: "0",
  });
  expect(validateEvidence(evidence)).toEqual([]);
  expect(evidence.kind).toBe("ci");
  expect(evidence.mode).toBe("ci");
  expect(evidence.commit).toBe(sha("c"));
  expect(evidence.bun).toBe(Bun.version);
  expect(evidence.jobs[0]?.arch).toBe("arm64");
});

test("a success with no passing test or with failures is refused (class 6)", () => {
  expect(validateEvidence({ ...ci, tests: { pass: 0, fail: 0 } })).not.toEqual([]);
  expect(validateEvidence({ ...ci, tests: { pass: 1, fail: 1 } })).not.toEqual([]);
  expect(
    validateEvidence({
      ...ci,
      jobs: [{ ...job, conclusion: "failure" }],
      tests: { pass: 0, fail: 0 },
    }),
  ).toEqual([]);
});

test("the schema's key lists match the validator's (no drift)", () => {
  const schema = JSON.parse(
    readFileSync(
      join(import.meta.dir, "..", "..", "packages/platform/schemas/evidence.schema.json"),
      "utf8",
    ),
  ) as {
    oneOf: {
      required: string[];
      properties: Record<string, unknown>;
    }[];
  };
  const byKind = new Map(
    schema.oneOf.map((variant) => [
      (variant.properties.kind as { const: "ci" | "run" }).const,
      variant,
    ]),
  );
  for (const [kind, keys] of [
    ["ci", CI_KEYS],
    ["run", RUN_KEYS],
  ] as const) {
    const variant = byKind.get(kind);
    if (variant === undefined) throw new Error(`the schema has no ${kind} variant`);
    expect(variant.required).toEqual([...keys]);
    expect(Object.keys(variant.properties)).toEqual([...keys]);
  }
});

test("the schema file is closed at every level and has both kinds (O3)", () => {
  const schema = JSON.parse(
    readFileSync(
      join(import.meta.dir, "..", "..", "packages/platform/schemas/evidence.schema.json"),
      "utf8",
    ),
  ) as {
    oneOf: {
      additionalProperties: false;
      properties: {
        kind: { const: string };
        mode: { const: string };
        jobs?: { items: { additionalProperties: false } };
        gates?: { items: { additionalProperties: false } };
        tests?: { additionalProperties: false };
        harness?: { additionalProperties: false };
        persona?: { additionalProperties: false };
      };
    }[];
  };
  expect(schema.oneOf).toHaveLength(2);
  for (const variant of schema.oneOf) {
    expect(variant.additionalProperties).toBe(false);
    expect(["ci", "run"]).toContain(variant.properties.kind.const);
    expect(["ci", "local-trusted"]).toContain(variant.properties.mode.const);
    for (const nested of [
      variant.properties.jobs?.items,
      variant.properties.gates?.items,
      variant.properties.tests,
      variant.properties.harness,
      variant.properties.persona,
    ]) {
      if (nested !== undefined) expect(nested.additionalProperties).toBe(false);
    }
  }
});

test("a run evidence may record `ci: not-run`, and only the ci gate (#59 point 8)", () => {
  // F1 has no CI port: the real run stops at `awaiting_ci` and must say so instead of claiming a green it never saw.
  const awaiting = { ...run, gates: [...run.gates, { name: "ci", verdict: "not-run" }] };
  expect(validateEvidence(awaiting)).toEqual([]);

  // No other gate may use it, and the schema says the same as the validator.
  const wrong = { ...run, gates: [{ name: "spec", verdict: "not-run" }] };
  expect(validateEvidence(wrong).join(" ")).toContain("may be not-run only for the ci gate");
  const schema = JSON.parse(
    readFileSync(
      join(import.meta.dir, "../../packages/platform/schemas/evidence.schema.json"),
      "utf8",
    ),
  ) as {
    oneOf: {
      properties: { gates?: { items?: { properties?: { verdict?: { enum?: string[] } } } } };
    }[];
  };
  const verdicts = schema.oneOf.flatMap(
    (variant) => variant.properties.gates?.items?.properties?.verdict?.enum ?? [],
  );
  expect(verdicts).toContain("not-run");
});

test("a run built from a monotonic clock keeps an integer duration (I2 demo finding)", () => {
  // `performance.now()` reads a float; the closed schema wants a non-negative integer for duration_ms.
  const built = buildRunEvidence({
    cardId: "c1",
    baseSha: sha("b"),
    headSha: sha("c"),
    gates: [{ name: "ci", verdict: "not-run" }],
    harnessName: "claude",
    harnessVersion: "9.9.9",
    personaName: "developer",
    personaDigest: `sha256:${"d".repeat(64)}`,
    startedAtMs: 1_000.4,
    finishedAtMs: 1_002.9,
  });
  expect(built.kind).toBe("ok");
  if (built.kind === "ok") {
    expect(built.evidence.duration_ms).toBe(3);
    expect(Number.isInteger(built.evidence.duration_ms)).toBe(true);
  }
});
