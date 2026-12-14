import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReviewRules, ScoreFinding, TaskEnvelope } from "@patrolworks/kernel";
import { type AbCase, CASES, caseInputs } from "../support/ab/cases.ts";
import {
  type Arm,
  type CallPort,
  type CallResult,
  decisionCases,
  MEASURED_PASS_TOKENS,
  plan,
  preflight,
  RUNS,
  report,
  run,
  THRESHOLD,
} from "../support/ab/runner.ts";
import type { CallRecord } from "../support/ab/scorer.ts";

const RULES: ReviewRules = {
  categories: new Set(["correctness", "tests", "scope", "safety"]),
  rubric_sha256: "c".repeat(64),
};

// The real persona texts: the preflight refuses an arm that does not carry the output contract (frente 3), so a
// placeholder text would be an arm the run could never make.
const ROOT = join(import.meta.dir, "..", "..");
const ARMS: readonly Arm[] = [
  {
    label: "A",
    name: "reviewer",
    digest: "a".repeat(64),
    text: readFileSync(join(ROOT, "test/support/ab/arms/a.md"), "utf8"),
  },
  {
    label: "B",
    name: "reviewer",
    digest: "b".repeat(64),
    text: readFileSync(join(ROOT, "content/personas/reviewer/agents/reviewer.md"), "utf8"),
  },
];

const taskFor = (item: AbCase): TaskEnvelope => ({
  schema_version: 1,
  execution_id: `e-${item.id}`,
  card_id: "c-a5",
  generation: 1,
  stage: "build-review",
  attempt: 1,
  candidate: "B",
  issue: { number: 0, snapshot_sha256: "a".repeat(64) },
  repository: { base_sha: "b".repeat(40), expected_head_sha: "b".repeat(40) },
  profile: { name: "reviewer", sha256: "d".repeat(64) },
  inputs: [],
  feedback: [],
  limits: { deadline_seconds: 120 },
});

type Behaviour = { hit?: boolean; falsePositive?: boolean; malformed?: boolean };

const answerFor = (item: AbCase, behaviour: Behaviour): string => {
  const task = taskFor(item);
  const findings: ScoreFinding[] = [];
  if (behaviour.hit === true)
    findings.push({
      severity: "major",
      category: "tests",
      summary: "the defect is here",
      location: `${item.target?.file ?? ""}:${item.target?.lines[0] ?? 1}`,
    });
  if (behaviour.falsePositive === true)
    findings.push({
      severity: "blocking",
      category: "safety",
      summary: "an invented blocker",
      location: "cards/c6.md:1",
    });
  return JSON.stringify({
    schema_version: 1,
    execution_id: task.execution_id,
    stage: task.stage,
    summary: "reviewed",
    observed_head_sha: task.repository.expected_head_sha,
    inputs: task.inputs,
    status: "scored",
    candidate: "B",
    rubric_sha256: RULES.rubric_sha256,
    categories: {
      correctness: { score: 4, evidence: "src:1" },
      tests: { score: 4, evidence: "tests:1" },
      scope: { score: 4, evidence: "diff" },
      safety: { score: 4, evidence: "env" },
    },
    findings,
  });
};

const fake =
  (behaviour: (item: AbCase, arm: Arm, run: number) => Behaviour): CallPort =>
  async (call, arm): Promise<CallResult> => {
    if (behaviour(call.case, arm, call.run).malformed === true)
      return { answer: "{not json", task: taskFor(call.case), tokens: 100 };
    return {
      answer: answerFor(call.case, behaviour(call.case, arm, call.run)),
      task: taskFor(call.case),
      tokens: 100,
    };
  };

const heldOut = CASES.filter((item) => item.group === "held-out");

test("the plan makes the sixty calls: ten cases, two arms, three runs, each cell once (#A5)", () => {
  const planned = plan(CASES, ARMS);
  expect(planned).toHaveLength(60);
  expect(planned).toHaveLength(CASES.length * ARMS.length * RUNS);
  const cells = planned.map((call) => `${call.label}\0${call.caseId}\0${call.run}`);
  expect(new Set(cells).size).toBe(planned.length);
  for (const call of planned) {
    expect(call.run >= 1 && call.run <= RUNS).toBe(true);
    expect(ARMS.map((arm) => arm.label)).toContain(call.label);
  }
  // Two arms on the same case sit next to each other: a drift in the harness cannot favour one arm.
  expect(planned[0]?.caseId).toBe(planned[1]?.caseId);
  expect(planned[0]?.label).not.toBe(planned[1]?.label);
});

test("a candidate that pre-empts two more held-out cases is promoted, with the digests recorded (#A5)", async () => {
  const records = await run(
    plan(CASES, ARMS),
    ARMS,
    fake((item, arm) =>
      arm.label === "B" && item.group === "held-out" && heldOut.indexOf(item) < 3
        ? { hit: true }
        : {},
    ),
  );
  const result = report(CASES, ARMS, records, RULES);
  expect(result.verdict).toBe("promote");
  expect(result.calls).toBe(60);
  expect(result.arms.map((arm) => arm.digest)).toEqual(["a".repeat(64), "b".repeat(64)]);
  expect(result.arms.map((arm) => arm.heldOut)).toEqual([0, 0.75]);
  expect(result.arms.map((arm) => arm.learned)).toEqual([0, 0]);
  expect(result.threshold).toEqual(THRESHOLD);
});

test("one more held-out case is not the margin, and a single run is not a catch (#A5)", async () => {
  const one = await run(
    plan(CASES, ARMS),
    ARMS,
    fake((item, arm) => (arm.label === "B" && item.id === heldOut[0]?.id ? { hit: true } : {})),
  );
  expect(report(CASES, ARMS, one, RULES).verdict).toBe("not-promote");
  const once = await run(
    plan(CASES, ARMS),
    ARMS,
    fake((item, arm, runName) =>
      arm.label === "B" && item.group === "held-out"
        ? heldOut.indexOf(item) === 0
          ? runName === 1
            ? { hit: true }
            : {}
          : heldOut.indexOf(item) < 3
            ? { hit: true }
            : {}
        : {},
    ),
  );
  const result = report(CASES, ARMS, once, RULES);
  // The first held-out case is caught in one run of three: it does not count, so B catches two, not three.
  expect(result.outcomes.find((item) => item.caseId === heldOut[0]?.id)?.arms.B?.hits).toBe(1);
  expect(result.arms.find((arm) => arm.label === "B")?.heldOut).toBeCloseTo(0.5);
  expect(result.verdict).toBe("promote");
});

test("a false positive on the control, or an invalid arm, stops the promotion (#A5)", async () => {
  const noisy = await run(
    plan(CASES, ARMS),
    ARMS,
    fake((item, arm) =>
      arm.label === "B" && item.group === "held-out" && heldOut.indexOf(item) < 3
        ? { hit: true }
        : arm.label === "B" && item.clean === true
          ? { falsePositive: true }
          : {},
    ),
  );
  const noise = report(CASES, ARMS, noisy, RULES);
  expect(noise.verdict).toBe("not-promote");
  expect(noise.reason).toContain("false positives");

  const broken = await run(
    plan(CASES, ARMS),
    ARMS,
    fake((item, arm) =>
      arm.label === "B" && item.id === heldOut[0]?.id ? { malformed: true } : {},
    ),
  );
  const invalid = report(CASES, ARMS, broken, RULES);
  expect(invalid.verdict).toBe("invalid");
  expect(invalid.arms.find((arm) => arm.label === "B")?.invalid).toBe(
    `invalid scoreResult in ${heldOut[0]?.id ?? ""} (syntax: not a single JSON object: expected string)`,
  );
  expect(invalid.arms.find((arm) => arm.label === "B")?.heldOut).toBeNull();
});

test("the token cap and the sixty calls are part of the registered threshold (#A5)", async () => {
  const records = await run(
    plan(CASES, ARMS),
    ARMS,
    fake((item, arm) =>
      arm.label === "B" && item.group === "held-out" && heldOut.indexOf(item) < 3
        ? { hit: true }
        : {},
    ),
  );
  const tokens = records.reduce((sum, record) => sum + record.tokens, 0);
  const tight = report(CASES, ARMS, records, RULES, { ...THRESHOLD, tokenCap: tokens - 1 });
  expect(tight.verdict).toBe("not-promote");
  expect(tight.reason).toContain("tokens");
  const short = report(CASES, ARMS, records.slice(0, 40), RULES);
  expect(short.verdict).toBe("not-promote");
  expect(short.reason).toContain("calls");
});

test("the decision set is the held-out four and the control; the learned five are memory (#A5)", () => {
  const decision = decisionCases(CASES);
  expect(decision.map((item) => item.id).sort()).toEqual(
    [
      "ab-clean",
      "ab-retained-adapter-argv",
      "ab-retained-instrument",
      "ab-retained-port-guard",
      "ab-retained-token-env",
    ].sort(),
  );
  expect(decision.some((item) => item.group === "learned")).toBe(false);
});

test("the decision run is thirty calls, and the report records the excluded memory (#A5)", async () => {
  const decision = decisionCases(CASES);
  const memory = CASES.filter((item) => !decision.includes(item)).map((item) => item.id);
  const retained = decision.filter((item) => item.group === "held-out");
  const records = await run(
    plan(decision, ARMS),
    ARMS,
    fake((item, arm) =>
      arm.label === "B" && retained.some((candidate) => candidate.id === item.id)
        ? { hit: true }
        : {},
    ),
  );
  expect(records).toHaveLength(30);
  const result = report(
    decision,
    ARMS,
    records,
    RULES,
    THRESHOLD,
    RUNS,
    "decision note",
    memory,
    "haiku",
  );
  expect(result.calls).toBe(30);
  expect(result.cases).toHaveLength(5);
  expect([...result.memory].sort()).toEqual([...memory].sort());
  expect(result.note).toBe("decision note");
  expect(result.model).toBe("haiku");
  expect(result.verdict).toBe("promote");
});

test("the report records the model the threshold was measured on (#A5)", () => {
  const decision = decisionCases(CASES);
  const records: never[] = [];
  const result = report(decision, ARMS, records, RULES, THRESHOLD, RUNS, "note", [], "haiku");
  expect(result.model).toBe("haiku");
});

const realPrompts = (): string[] => [
  readFileSync(join(import.meta.dir, "../../content/personas/reviewer/agents/reviewer.md"), "utf8"),
  readFileSync(join(import.meta.dir, "../support/ab/arms/a.md"), "utf8"),
  readFileSync(join(import.meta.dir, "../../content/rubrics/review/rubric.json"), "utf8"),
  JSON.stringify(taskFor(CASES[0] as AbCase)),
  JSON.stringify(taskFor(CASES[9] as AbCase)),
];

test("the pre-flight passes on the real cases, the real prompts and the cap (#A5)", () => {
  expect(
    preflight({
      cases: CASES,
      arms: ARMS,
      threshold: THRESHOLD,
      prompts: realPrompts(),
      inputsOf: caseInputs,
    }),
  ).toEqual({ ok: true });
  expect(THRESHOLD.tokenCap).toBeGreaterThanOrEqual(MEASURED_PASS_TOKENS);
});

test("the pre-flight refuses an empty input, a leaking prompt or a low cap, before a call (#A5)", () => {
  const empty = CASES.map((item) =>
    item.id === "ab-home-repo" ? { ...item, files: { ...item.files, "spec.md": "" } } : item,
  );
  expect(
    preflight({
      cases: empty,
      arms: ARMS,
      threshold: THRESHOLD,
      prompts: realPrompts(),
      inputsOf: caseInputs,
    }),
  ).toMatchObject({ ok: false, reason: "the case ab-home-repo has an empty spec input" });
  expect(
    preflight({
      cases: CASES,
      arms: ARMS,
      threshold: THRESHOLD,
      prompts: [...realPrompts(), "the baseline was better"],
      inputsOf: caseInputs,
    }),
  ).toMatchObject({
    ok: false,
    reason: "the leak rule fires on a prompt the run stages; it would invalidate an arm",
  });
  expect(
    preflight({
      cases: CASES,
      arms: ARMS,
      threshold: { ...THRESHOLD, tokenCap: 100_000 },
      prompts: realPrompts(),
      inputsOf: caseInputs,
    }),
  ).toMatchObject({
    ok: false,
    reason: `the token cap 100000 is below the measured pass ${MEASURED_PASS_TOKENS}`,
  });
});

test("the pre-flight refuses a case that names the harness's bookkeeping to the reviewer (#A5)", () => {
  const bookkeeping = CASES.map((item) =>
    item.id === "ab-home-repo"
      ? { ...item, files: { ...item.files, "spec.md": "# Spec\n\nNo defect here.\n" } }
      : item,
  );
  expect(
    preflight({
      cases: bookkeeping,
      arms: ARMS,
      threshold: THRESHOLD,
      prompts: realPrompts(),
      inputsOf: caseInputs,
    }),
  ).toMatchObject({
    ok: false,
    reason: "the case ab-home-repo names the harness's bookkeeping in its spec",
  });
});

test("the report lists a typed diagnostic for every invalid call, in both arms (#A5 diag)", () => {
  const itemA = CASES.find((item) => item.id === "ab-retained-adapter-argv");
  const itemB = CASES.find((item) => item.id === "ab-retained-token-env");
  if (itemA === undefined || itemB === undefined) throw new Error("no case");
  const machinePath = "/srv/machine/private/key.pem";
  const echoed = JSON.stringify({
    schema_version: 1,
    execution_id: taskFor(itemA).execution_id,
    stage: "build-review",
    summary: "reviewed",
    observed_head_sha: taskFor(itemA).repository.expected_head_sha,
    inputs: [],
    status: "scored",
    candidate: "B",
    rubric_sha256: RULES.rubric_sha256,
    categories: {
      correctness: { score: 4, evidence: "src:1" },
      tests: { score: 4, evidence: "tests:1" },
      scope: { score: 4, evidence: "diff" },
      safety: { score: 4, evidence: "env" },
    },
    findings: [{ severity: "major", category: machinePath, summary: "x", location: "src:1" }],
  });
  const records: CallRecord[] = [
    { label: "A", caseId: itemA.id, task: taskFor(itemA), answer: echoed, tokens: 5 },
    { label: "B", caseId: itemB.id, task: taskFor(itemB), answer: "", tokens: 0, missing: true },
  ];
  const result = report(CASES, ARMS, records, RULES);
  // The verdict and the reason keep their shape; the reason now carries the detailed cause.
  expect(result.verdict).toBe("invalid");
  expect(result.reason).toBe(
    `A: invalid scoreResult in ${itemA.id} (schema: ${result.diagnostics[0]?.message})`,
  );
  expect(result.diagnostics).toHaveLength(2);
  expect(result.diagnostics[0]).toMatchObject({ label: "A", caseId: itemA.id, code: "schema" });
  expect(result.diagnostics[0]?.message).toContain("[path]");
  expect(result.diagnostics[1]).toMatchObject({
    label: "B",
    caseId: itemB.id,
    code: "missing-or-empty",
    message: "missing/empty result (no result file)",
    bytes: 0,
    sha256: null,
  });
  expect(result.diagnostics[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(result.diagnostics[0]?.bytes).toBe(new TextEncoder().encode(echoed).length);
  // The report is publishable: no machine path and no raw answer text in it.
  const published = JSON.stringify(result);
  expect(published).not.toContain(machinePath);
  expect(published).not.toContain("/srv/machine");
  expect(published).not.toContain("reviewed");
});

test("the report carries the instrument metadata it was given, and an empty one by default (#A5)", () => {
  const decision = decisionCases(CASES);
  const instrument = { head: "e".repeat(40), version: "0.0.0", at: "2026-12-15T12:00:00.000Z" };
  const result = report(
    decision,
    ARMS,
    [],
    RULES,
    THRESHOLD,
    RUNS,
    "note",
    [],
    "haiku",
    instrument,
  );
  expect(result.instrument).toEqual(instrument);
  expect(report(decision, ARMS, [], RULES).instrument).toEqual({ head: null, version: "", at: "" });
});
