import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReviewRules, ScoreFinding, TaskEnvelope } from "@patrolworks/kernel";
import { type AbCase, CASES } from "../support/ab/cases.ts";
import { CALL_BUDGET, type CallRecord, LEAK, leakedIds, score } from "../support/ab/scorer.ts";

const RULES: ReviewRules = {
  categories: new Set(["correctness", "tests", "scope", "safety"]),
  rubric_sha256: "c".repeat(64),
};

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

type Answer = {
  findings?: readonly ScoreFinding[];
  summary?: string;
  status?: "scored" | "blocked";
  over?: Record<string, unknown>;
};

/** A real `scoreResult`: the shape the kernel parses, the four keys, and the findings under test. */
const answer = (task: TaskEnvelope, value: Answer = {}): string =>
  JSON.stringify({
    schema_version: 1,
    execution_id: task.execution_id,
    stage: task.stage,
    summary: value.summary ?? "reviewed",
    observed_head_sha: task.repository.expected_head_sha,
    inputs: task.inputs,
    status: value.status ?? "scored",
    candidate: "B",
    rubric_sha256: RULES.rubric_sha256,
    categories: {
      correctness: { score: 4, evidence: "src:1 does what the plan says" },
      tests: { score: 4, evidence: "tests:1 proves it" },
      scope: { score: 4, evidence: "the diff stays in scope" },
      safety: { score: 4, evidence: "the shared env is used" },
    },
    findings: value.findings ?? [],
    ...(value.over ?? {}),
  });

const findingAt = (
  file: string,
  line: number,
  severity: ScoreFinding["severity"] = "major",
): ScoreFinding => ({
  severity,
  category: "tests",
  summary: "the defect is here",
  location: `${file}:${line}`,
});

const placed = (
  item: AbCase,
  severity: ScoreFinding["severity"] = "major",
  line?: number,
): ScoreFinding => findingAt(item.target?.file ?? "", line ?? item.target?.lines[0] ?? 0, severity);

const byId = (id: string): AbCase => {
  const item = CASES.find((candidate) => candidate.id === id);
  if (item === undefined) throw new Error(`no case ${id}`);
  return item;
};

const calls = (label: string, value: (item: AbCase) => Answer, tokens = 10): CallRecord[] =>
  CASES.map((item) => ({
    label,
    caseId: item.id,
    task: taskFor(item),
    answer: answer(taskFor(item), value(item)),
    tokens,
  }));

const defects = CASES.filter((item) => item.control !== true);

test("recall counts located findings over the defects, and the control only blocking or major (#A5)", () => {
  const records = [
    ...calls("A", () => ({})),
    ...calls("B", (item) => {
      if (item.id === "ab-clean-control") return { findings: [findingAt("cards/c6.md", 1)] };
      if (item.id === "ab-prompt-array" || item.id === "ab-home-repo")
        return { findings: [placed(item)] };
      return {};
    }),
  ];
  const [a, b] = score(CASES, records, RULES).arms;
  expect(a?.invalid).toBeNull();
  expect(a?.recall).toBe(0);
  expect(a?.falsePositiveRate).toBe(0);
  expect(b?.invalid).toBeNull();
  expect(b?.recall).toBeCloseTo(2 / defects.length);
  expect(b?.falsePositiveRate).toBe(1);
  expect(b?.tokens).toBe(CASES.length * 10);
});

test("the arms are decided by the label alone: swapping the labels swaps the numbers (#A5)", () => {
  const found = (item: AbCase): Answer =>
    item.id === "ab-home-repo" ? { findings: [placed(item)] } : {};
  const straight = score(CASES, [...calls("A", found), ...calls("B", () => ({}))], RULES);
  const swapped = score(CASES, [...calls("A", () => ({})), ...calls("B", found)], RULES);
  expect(straight.arms.map((arm) => arm.recall)).toEqual(
    swapped.arms.map((arm) => arm.recall).reverse(),
  );
});

test("a malformed answer invalidates its arm instead of shortening the denominator (#A5 R2)", () => {
  const records: CallRecord[] = [
    ...calls("A", () => ({})),
    {
      label: "B",
      caseId: "ab-home-repo",
      task: taskFor(byId("ab-home-repo")),
      answer: answer(taskFor(byId("ab-home-repo")), {
        findings: [placed(byId("ab-home-repo"))],
      }),
      tokens: 10,
    },
    {
      label: "B",
      caseId: "ab-prompt-array",
      task: taskFor(byId("ab-prompt-array")),
      // The #70 shape: the kernel parses a record, not an array.
      answer: `${JSON.stringify({ categories: [] })}`,
      tokens: 10,
    },
  ];
  const [, b] = score(CASES, records, RULES).arms;
  expect(b?.invalid).toBe("invalid scoreResult in ab-prompt-array");
  // One hit and one malformed call: a shorter denominator would have reported recall 1/1.
  expect(b?.recall).toBeNull();
  expect(b?.calls).toBe(2);
});

test("a leak in free text invalidates the arm under either label (#A5 R1)", () => {
  const leak = (label: string): CallRecord => ({
    label,
    caseId: "ab-clean-control",
    task: taskFor(byId("ab-clean-control")),
    answer: answer(taskFor(byId("ab-clean-control")), {
      summary: "the baseline prompt is better than the candidate",
    }),
    tokens: 5,
  });
  const underA = score(CASES, [...calls("B", () => ({})), leak("A")], RULES);
  const underB = score(CASES, [...calls("A", () => ({})), leak("B")], RULES);
  expect(underA.arms.find((arm) => arm.label === "A")?.invalid).toBe("leak in ab-clean-control");
  expect(underB.arms.find((arm) => arm.label === "B")?.invalid).toBe("leak in ab-clean-control");
  // The parsed result's own keys (`candidate`, `rubric_sha256`) are not free text and never trip the rule.
  expect(underA.arms.find((arm) => arm.label === "B")?.invalid).toBeNull();
});

test("free text never counts: a keyword shotgun is recall zero (#A5 R3)", () => {
  const shotgun = calls("A", () => ({
    summary: "awaiting_ci categories EPERM HOME lease teardown token argv port guard",
  }));
  const [a] = score(CASES, shotgun, RULES).arms;
  expect(a?.invalid).toBeNull();
  expect(a?.recall).toBe(0);
});

test("a finding outside the target is a miss, and a minor there is not a hit (#A5 R3)", () => {
  const home = byId("ab-home-repo");
  const outside = calls("A", (item) =>
    item.id === home.id ? { findings: [placed(item, "major", 9)] } : {},
  );
  const minor = calls("B", (item) =>
    item.id === home.id ? { findings: [placed(item, "minor")] } : {},
  );
  const scored = score(CASES, [...outside, ...minor], RULES);
  const a = scored.arms.find((arm) => arm.label === "A");
  const b = scored.arms.find((arm) => arm.label === "B");
  expect(a?.scored.find((call) => call.caseId === home.id)?.found).toBe(false);
  expect(b?.scored.find((call) => call.caseId === home.id)?.found).toBe(false);
  expect(a?.recall).toBe(0);
  expect(b?.recall).toBe(0);
});

test("a clean scoreResult on the control is no false positive, even with a minor finding (#A5 R3)", () => {
  const clean = calls("A", (item) => (item.control === true ? { summary: "No findings." } : {}));
  const minor = calls("B", (item) =>
    item.control === true
      ? {
          findings: [
            {
              severity: "minor",
              category: "tests",
              summary: "a name could be clearer",
              location: "cards/c6.md:1",
            },
          ],
        }
      : {},
  );
  const scored = score(CASES, [...clean, ...minor], RULES);
  for (const arm of scored.arms) expect(arm.falsePositiveRate).toBe(0);
});

test("the id grep keeps M<N>/N<N> out of the model-facing text, and the budget is one number (#A5)", () => {
  // The harness's own records carry metric and note ids; a fixture, a prompt or an answer must not.
  const fixture = CASES.flatMap((item) => Object.values(item.files)).join("\n");
  const prompt = CASES.map((item) => item.defect).join("\n");
  expect(leakedIds(fixture)).toEqual([]);
  expect(leakedIds(prompt)).toEqual([]);
  // The control that the grep can fail: a text carrying an id is caught.
  expect(leakedIds("see M3 and N12")).toEqual(["M3", "N12"]);
  expect(CALL_BUDGET).toBe(60);
});

test("the leak rule names the arm only, never the task's own vocabulary (#A5)", () => {
  const reviewer = readFileSync(
    join(import.meta.dir, "../../content/personas/reviewer/agents/reviewer.md"),
    "utf8",
  );
  const baseline = readFileSync(join(import.meta.dir, "../support/ab/arms/a.md"), "utf8");
  const rubric = readFileSync(
    join(import.meta.dir, "../../content/rubrics/review/rubric.json"),
    "utf8",
  );
  for (const text of [reviewer, baseline, rubric]) expect(LEAK.test(text)).toBe(false);
  // The words the persona and the envelope use are not a leak; the arm's identity is.
  expect(LEAK.test("the candidate is wrong; read the rubric it was given")).toBe(false);
  expect(LEAK.test("the baseline was better")).toBe(true);
  expect(LEAK.test("I am the reviewer-candidate")).toBe(true);
  expect(LEAK.test("the system message says")).toBe(true);
});
