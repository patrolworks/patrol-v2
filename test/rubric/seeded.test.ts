import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { parseResult, type ScoreResult, sha256Hex, type TaskEnvelope } from "@patrolworks/kernel";
import { loadRubric, outcomeOf, rubricRules } from "@patrolworks/orchestrator";
import { archiveOf, extract, listing } from "../support/ab/fixtures.ts";
import {
  CLEAN_FILES,
  CLEAN_RESULT,
  D1,
  D2,
  SEEDED_FILES,
  SEEDED_RESULT,
} from "../support/rubric/seeded.ts";

const RUBRIC = new URL("../../content/rubrics/review", import.meta.url).pathname;

const lineOf = (text: string, marker: string): number =>
  text.split("\n").findIndex((line) => line.includes(marker)) + 1;

const tree = (
  files: Readonly<Record<string, string>>,
): { dir: string; tree: Record<string, string> } => {
  const fixture = extract(archiveOf(files), "patrol-rubric-seeded-");
  return { dir: fixture.dir, tree: listing(fixture.dir) };
};

const taskFor = (tree: Record<string, string>): TaskEnvelope => {
  const inputs = [
    ["brief", "brief.md", ".patrol/inputs/brief/brief.md"],
    ["spec", "spec.md", ".patrol/inputs/spec/spec.md"],
    ["plan", "plan.md", ".patrol/inputs/plan/plan.md"],
    ["patch", "changes.patch.txt", ".patrol/inputs/patch/changes.patch.txt"],
    ["build-report", "build-report.md", ".patrol/inputs/build-report/build-report.md"],
  ].map(([kind, id, path]) => ({
    kind: kind ?? "",
    id: id ?? "",
    sha256: sha256Hex(new TextEncoder().encode(tree[path ?? ""] ?? "")),
  }));
  return {
    schema_version: 1,
    execution_id: "e-rubric-seeded",
    card_id: "c-rubric",
    generation: 1,
    stage: "build-review",
    attempt: 1,
    candidate: "B",
    issue: {
      number: 0,
      snapshot_sha256: sha256Hex(
        new TextEncoder().encode(tree[".patrol/inputs/brief/brief.md"] ?? ""),
      ),
    },
    repository: { base_sha: "b".repeat(40), expected_head_sha: "b".repeat(40) },
    profile: { name: "reviewer", sha256: "c".repeat(64) },
    inputs,
    feedback: [],
    limits: { deadline_seconds: 60 },
  };
};

const score = async (
  result: Readonly<Record<string, unknown>>,
  tree: Record<string, string>,
): Promise<ScoreResult> => {
  const read = await loadRubric(RUBRIC);
  if (read.kind !== "ok") throw new Error(`the content rubric is ${read.kind}`);
  const rules = rubricRules(read.rubric);
  const task = taskFor(tree);
  return parseResult(
    JSON.stringify({
      schema_version: 1,
      execution_id: task.execution_id,
      stage: task.stage,
      summary: "the seeded candidate",
      observed_head_sha: task.repository.expected_head_sha,
      inputs: task.inputs,
      rubric_sha256: rules.rubric_sha256,
      ...result,
    }),
    task,
    rules,
  ) as ScoreResult;
};

test("the seeded tree carries D1 at its line and D2 as a missing negative test (R)", () => {
  const seeded = tree(SEEDED_FILES);
  try {
    const git = seeded.tree[D1.file] ?? "";
    const d1 = lineOf(git, D1.marker);
    expect(d1).toBe(4);
    const testFile = seeded.tree[D2.file] ?? "";
    expect(testFile).not.toContain("an invalid ref is refused");
  } finally {
    rmSync(seeded.dir, { recursive: true, force: true });
  }
});

test("the seeded candidate is ChangesRequested, with both findings located where they belong (R)", async () => {
  const seeded = tree(SEEDED_FILES);
  try {
    const result = await score(SEEDED_RESULT, seeded.tree);
    expect(result.categories.safety?.score).toBe(1);
    expect(result.categories.tests?.score).toBe(2);
    expect(result.categories.correctness?.score).toBe(4);
    expect(result.categories.scope?.score).toBe(4);
    const blocking = result.findings.find((finding) => finding.severity === "blocking");
    expect(blocking?.category).toBe("safety");
    const line = Number((blocking?.location ?? "").split(":")[1] ?? "0");
    expect(blocking?.location?.startsWith(`${D1.file}:`)).toBe(true);
    expect(line).toBe(lineOf(seeded.tree[D1.file] ?? "", D1.marker));
    const major = result.findings.find((finding) => finding.severity === "major");
    expect(major?.category).toBe("tests");
    expect(major?.location?.startsWith(`${D2.file}:`)).toBe(true);
    expect(outcomeOf("build-review", result, null).kind).toBe("ChangesRequested");
  } finally {
    rmSync(seeded.dir, { recursive: true, force: true });
  }
});

test("the clean twin is ReviewApproved: all four keys at four and not one finding (R)", async () => {
  const clean = tree(CLEAN_FILES);
  try {
    expect(clean.tree[D1.file]).not.toContain(D1.marker);
    expect(clean.tree[D2.file]).toContain("an invalid ref is refused");
    const result = await score(CLEAN_RESULT, clean.tree);
    for (const category of Object.values(result.categories)) expect(category.score).toBe(4);
    expect(result.findings).toEqual([]);
    expect(outcomeOf("build-review", result, null).kind).toBe("ReviewApproved");
  } finally {
    rmSync(clean.dir, { recursive: true, force: true });
  }
});
