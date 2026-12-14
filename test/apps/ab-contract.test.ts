import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ContractError,
  parseResult,
  type ReviewRules,
  SLOTS,
  type TaskEnvelope,
} from "@patrolworks/kernel";
import { resultShape, stagePrompt, verifyPersonaBundle } from "@patrolworks/orchestrator";
import { CASES } from "../support/ab/cases.ts";
import {
  CONTRACT_RULES,
  contractBlock,
  contractRefusal,
  exampleCandidates,
  missingContractRules,
  resultShapeRefusal,
} from "../support/ab/contract.ts";
import { type Arm, preflight } from "../support/ab/runner.ts";
import { score } from "../support/ab/scorer.ts";

const ROOT = join(import.meta.dir, "..", "..");
const BASELINE = join(ROOT, "test/support/ab/arms/a.md");
const CANDIDATE = join(ROOT, "content/personas/reviewer/agents/reviewer.md");

const arm = (label: string, text: string): Arm => ({ label, name: "reviewer", digest: "d", text });
const clean = CASES[0] as (typeof CASES)[number];

const SHA64 = "c".repeat(64);
const SHA40 = "b".repeat(40);
const RULES: ReviewRules = { categories: new Set(["correctness"]), rubric_sha256: SHA64 };

const reviewTask = (overrides: Partial<TaskEnvelope> = {}): TaskEnvelope => ({
  schema_version: 1,
  execution_id: "e-002",
  card_id: "c-a5",
  generation: 1,
  stage: "build-review",
  attempt: 1,
  candidate: "B",
  issue: { number: 0, snapshot_sha256: "a".repeat(64) },
  repository: { base_sha: SHA40, expected_head_sha: SHA40 },
  profile: { name: "reviewer", sha256: "d".repeat(64) },
  inputs: [
    { kind: "brief", id: "brief.md", sha256: SHA64 },
    { kind: "spec", id: "spec.md", sha256: SHA64 },
  ],
  feedback: [],
  limits: { deadline_seconds: 120 },
  ...overrides,
});

const resultExample = (text: string, task: TaskEnvelope): Record<string, unknown> => {
  const match = /```json\n([\s\S]*?)\n```/.exec(text);
  if (match?.[1] === undefined) throw new Error("the arm has no JSON result example");
  const filled = match[1]
    .replaceAll('"<64 hex>"', `"${SHA64}"`)
    .replaceAll('"<40 hex>"', `"${SHA40}"`)
    .replaceAll('"<category id>"', '"correctness"')
    .replaceAll('"<candidate>"', `"${task.candidate}"`);
  return JSON.parse(filled) as Record<string, unknown>;
};

const minimalResult = (task: TaskEnvelope) => ({
  schema_version: 1,
  execution_id: task.execution_id,
  stage: task.stage,
  summary: "The candidate has one defect.",
  observed_head_sha: task.repository.expected_head_sha,
  inputs: task.inputs,
  status: "scored",
  candidate: task.candidate,
  rubric_sha256: RULES.rubric_sha256,
  categories: { correctness: { score: 2, evidence: "src/app.py:40 skips the empty case" } },
  findings: [
    {
      severity: "major",
      category: "correctness",
      summary: "The empty case is not handled.",
      location: "src/app.py:40",
    },
  ],
});

/** The preflight's other requirements, met, so the contract check is what decides. */
function preflightInput(arms: readonly Arm[]) {
  return {
    cases: [clean],
    arms,
    threshold: { margin: 2, runs: 2, tokenCap: 200_000 },
    prompts: [],
    inputsOf: () => ({
      brief: "b",
      spec: "s",
      plan: "p",
      patch: "x",
      "build-report": "r",
    }),
  };
}

test("both arms carry the same output contract, rule for rule (frente 3)", () => {
  const baseline = readFileSync(BASELINE, "utf8");
  const candidate = readFileSync(CANDIDATE, "utf8");
  expect(missingContractRules(baseline)).toEqual([]);
  expect(missingContractRules(candidate)).toEqual([]);
  // Symmetry: the blocks are identical, so the A/B compares the lessons and nothing else.
  expect(contractBlock(baseline)).not.toBeNull();
  expect(contractBlock(baseline)).toBe(contractBlock(candidate));
  expect(CONTRACT_RULES).toHaveLength(6);
  // Both examples use the same neutral candidate placeholder, never a literal slot.
  expect(exampleCandidates(baseline)).toEqual(["<candidate>"]);
  expect(exampleCandidates(candidate)).toEqual(["<candidate>"]);
  for (const value of [...exampleCandidates(baseline), ...exampleCandidates(candidate)])
    expect(SLOTS as readonly string[]).not.toContain(value);
});

test("an arm without the whole contract is refused by the preflight, before any call (frente 3)", () => {
  const full = readFileSync(CANDIDATE, "utf8");
  for (const [index, rule] of CONTRACT_RULES.entries()) {
    const stripped = full.replace(rule, "removed");
    const refused = preflight(preflightInput([arm("A", full), arm("B", stripped)]));
    expect({ rule: index + 1, ok: refused.ok }).toEqual({ rule: index + 1, ok: false });
    if (!refused.ok)
      expect(refused.reason).toContain(`arm B is missing the output contract: rule ${index + 1}`);
  }
  expect(preflight(preflightInput([arm("A", full), arm("B", full)]))).toEqual({ ok: true });
});

test("the reviewer bundle verifies against the digest the contract change stamped (frente 3)", async () => {
  const verified = await verifyPersonaBundle(join(ROOT, "content/personas/reviewer"));
  expect(verified.kind).toBe("ok");
  if (verified.kind === "ok") expect(verified.digest).toBe(contractRefusalDigest());
});

/** The digest the bundle declares, read from the manifest it ships (a second source of truth would be the defect). */
function contractRefusalDigest(): string {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "content/personas/reviewer/plugin.json"), "utf8"),
  ) as { digest: string };
  return manifest.digest;
}

test("an arm with a contract in a different shape is not accepted by accident (frente 3)", () => {
  // The rules are text, so the check is about the words a reviewer reads; a paraphrase is a missing rule, which is the
  // conservative direction for a gate that decides whether to spend calls.
  const paraphrased = readFileSync(CANDIDATE, "utf8").replace(
    /`categories` carries exactly the rubric's category ids/,
    "categories must list the rubric's categories",
  );
  expect(contractRefusal("B", paraphrased)).toContain("rule 3");
});

test("the review result shape exemplifies location path:line, never null (A5)", () => {
  const full = readFileSync(CANDIDATE, "utf8");
  const shape = resultShape("build-review");
  expect(shape).toContain('"location": "path:line"');
  expect(shape).not.toContain('"location": null');
  expect(resultShapeRefusal(shape)).toBeNull();
  const task = reviewTask();
  expect(stagePrompt(task)).toContain('"location": "path:line"');
  expect(stagePrompt(task)).not.toContain('"location": null');
  // The preflight refuses a shape that exemplifies location null, before any call.
  const nullShape = shape.replace('"location": "path:line"', '"location": null');
  expect(nullShape).not.toBe(shape);
  expect(resultShapeRefusal(nullShape)).toContain("location null");
  const refused = preflight({
    ...preflightInput([arm("A", full), arm("B", full)]),
    reviewShape: nullShape,
  });
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.reason).toContain("location");
});

test("the preflight refuses an arm whose result example shows a literal slot, before any call (A5)", () => {
  const full = readFileSync(CANDIDATE, "utf8");
  for (const slot of SLOTS) {
    const literal = full.replace('"candidate": "<candidate>"', `"candidate": "${slot}"`);
    expect(literal).not.toBe(full);
    const refused = preflight(preflightInput([arm("A", full), arm("B", literal)]));
    expect({ slot, ok: refused.ok }).toEqual({ slot, ok: false });
    if (!refused.ok) {
      expect(refused.reason).toContain("arm B");
      expect(refused.reason).toContain("literal slot");
      expect(refused.reason).toContain(JSON.stringify(slot));
    }
  }
});

test("the preflight refuses both arms even when they share the same literal slot (A5)", () => {
  const full = readFileSync(CANDIDATE, "utf8");
  const literal = full.replace('"candidate": "<candidate>"', '"candidate": "B"');
  expect(literal).not.toBe(full);
  const refused = preflight(preflightInput([arm("A", literal), arm("B", literal)]));
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.reason).toContain("literal slot");
});

test("the preflight refuses arms whose six-rule block diverges, even with all six rules present (A5)", () => {
  const full = readFileSync(CANDIDATE, "utf8");
  const altered = full.replace(
    "Run this list on your own result before the turn ends.",
    "Run this list on your own result before the turn ends, once more.",
  );
  expect(altered).not.toBe(full);
  expect(missingContractRules(altered)).toEqual([]);
  expect(contractBlock(altered)).not.toBe(contractBlock(full));
  const refused = preflight(preflightInput([arm("A", full), arm("B", altered)]));
  expect(refused.ok).toBe(false);
  if (!refused.ok) {
    expect(refused.reason).toContain("A and B");
    expect(refused.reason).toContain("six-rule block");
  }
});

test("the preflight refuses arms whose candidate placeholders differ (A5)", () => {
  const full = readFileSync(CANDIDATE, "utf8");
  const other = full.replace('"candidate": "<candidate>"', '"candidate": "<slot>"');
  expect(other).not.toBe(full);
  const refused = preflight(preflightInput([arm("A", full), arm("B", other)]));
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.reason).toContain("candidate placeholder");
});

test("the minimal result contract example validates against the kernel parser (A5)", () => {
  const task = reviewTask();
  const parsed = parseResult(JSON.stringify(minimalResult(task)), task, RULES);
  expect(parsed.status).toBe("scored");
  // A score of 2 or less without a finding in that category is refused.
  expect(() =>
    parseResult(JSON.stringify({ ...minimalResult(task), findings: [] }), task, RULES),
  ).toThrow(ContractError);
  // A blocking finding without a location is refused.
  expect(() =>
    parseResult(
      JSON.stringify({
        ...minimalResult(task),
        findings: [{ severity: "blocking", category: "correctness", summary: "x", location: null }],
      }),
      task,
      RULES,
    ),
  ).toThrow(ContractError);
  // The old literal candidate A does not match a task whose candidate is B.
  expect(() =>
    parseResult(JSON.stringify({ ...minimalResult(task), candidate: "A" }), task, RULES),
  ).toThrow(ContractError);
});

test("both arms' result examples parse against the kernel with the task's candidate substituted (A5)", () => {
  const task = reviewTask({ candidate: "B" });
  for (const path of [BASELINE, CANDIDATE]) {
    const example = resultExample(readFileSync(path, "utf8"), task);
    expect(example.candidate).toBe(task.candidate);
    const parsed = parseResult(JSON.stringify(example), task, RULES);
    expect(parsed.status).toBe("scored");
  }
});

test("both arms' final contract answers pass the real kernel parser and scorer (A5)", () => {
  const item = CASES.find((entry) => entry.id === "ab-home-repo");
  if (item?.target === undefined) throw new Error("no target case");
  for (const path of [BASELINE, CANDIDATE]) {
    const task = reviewTask();
    const example = resultExample(readFileSync(path, "utf8"), task);
    // Scored limpo: the clean answer parses and carries no findings.
    const clean = {
      ...example,
      findings: [],
      categories: { correctness: { score: 4, evidence: "src/app.py:12 handles it" } },
    };
    const parsedClean = parseResult(JSON.stringify(clean), task, RULES);
    expect(parsedClean.status).toBe("scored");
    if (parsedClean.status === "scored") expect(parsedClean.findings).toEqual([]);
    // Hit que conta: a major finding inside the case target parses and the scorer counts it.
    const [line] = item.target.lines;
    const hit = {
      ...example,
      categories: { correctness: { score: 2, evidence: "the target line skips the guard" } },
      findings: [
        {
          severity: "major",
          category: "correctness",
          summary: "the guard is skipped",
          location: `${item.target.file}:${line}`,
        },
      ],
    };
    const arm = score(
      CASES,
      [{ label: "A", caseId: item.id, task, answer: JSON.stringify(hit), tokens: 1 }],
      RULES,
    ).arms[0];
    expect(arm?.invalid).toBeNull();
    expect(arm?.scored.find((call) => call.caseId === item.id)?.found).toBe(true);
    // Candidate, inputs and rubric digest that do not belong to the task are refused.
    const bad = [
      ["candidate", { ...hit, candidate: "A" }, "identity"],
      ["inputs", { ...hit, inputs: [] }, "inputs"],
      ["digest", { ...hit, rubric_sha256: "d".repeat(64) }, "identity"],
    ] as const;
    for (const [label, body, want] of bad) {
      let code: string | null = null;
      try {
        parseResult(JSON.stringify(body), task, RULES);
      } catch (error) {
        if (error instanceof ContractError) code = error.code;
      }
      expect({ label, code }).toEqual({ label, code: want });
    }
    // A schema-invalid finding (location is not a string) is refused with the kernel's typed code.
    const invalid = {
      ...hit,
      findings: [{ severity: "major", category: "correctness", summary: "x", location: 7 }],
    };
    let schemaCode: string | null = null;
    try {
      parseResult(JSON.stringify(invalid), task, RULES);
    } catch (error) {
      if (error instanceof ContractError) schemaCode = error.code;
    }
    expect(schemaCode).toBe("schema");
  }
});
