import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseResult, type ReviewRules, type ScoreResult } from "@patrolworks/kernel";
import {
  loadRubric,
  REVIEW_STAGES,
  rubricDigest,
  rubricRules,
  SCALE_POINTS,
  SEVERITIES,
} from "@patrolworks/orchestrator";

const DIR = resolve(import.meta.dir, "../../content/rubrics/review");
const FILE = join(DIR, "rubric.json");
const TEXT = readFileSync(FILE, "utf8");

const copied = (mutate: (dir: string) => void): string => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-rubric-"));
  cpSync(DIR, dir, { recursive: true });
  mutate(dir);
  return dir;
};

test("the review rubric carries the four exact keys, one line per stage and the 0-4 scale (R)", async () => {
  const read = await loadRubric(DIR);
  if (read.kind !== "ok") throw new Error(`the content rubric is ${read.kind}`);
  const { document } = read.rubric;
  expect(Object.keys(document.categories).sort()).toEqual([
    "correctness",
    "safety",
    "scope",
    "tests",
  ]);
  for (const [key, category] of Object.entries(document.categories)) {
    expect({ key, stages: Object.keys(category.stages).sort() }).toEqual({
      key,
      stages: [...REVIEW_STAGES].sort(),
    });
    expect({ key, scale: Object.keys(category.scale).sort() }).toEqual({
      key,
      scale: [...SCALE_POINTS].sort(),
    });
    for (const line of [...Object.values(category.stages), ...Object.values(category.scale)])
      expect(line.trim().length).toBeGreaterThan(0);
  }
  expect(Object.keys(document.severities).sort()).toEqual([...SEVERITIES].sort());
  expect(document.severities.blocking?.examples.join(" ")).toMatch(/#70.*#63.*#71/);
  expect(document.severities.major?.examples.join(" ")).toMatch(/#38.*#67/);
  expect(document.severities.minor?.means).toContain("never findings");
});

test("the digest is the canonical bare hex, stable under key order and CRLF, and any change moves it (R)", async () => {
  const read = await loadRubric(DIR);
  if (read.kind !== "ok") throw new Error(`the content rubric is ${read.kind}`);
  const { document, digest } = read.rubric;
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
  expect(document.sha256).toBe(digest);
  expect(rubricDigest(document)).toBe(digest);

  // Key order never moves the digest: the canonical JSON sorts.
  const reordered = {
    sha256: document.sha256,
    severities: document.severities,
    categories: Object.fromEntries(Object.entries(document.categories).reverse()),
    version: document.version,
    name: document.name,
  };
  expect(rubricDigest(reordered)).toBe(digest);

  // CRLF in the file never moves it: the digest is over the parsed document.
  const crlf = mkdtempSync(join(tmpdir(), "patrol-rubric-crlf-"));
  try {
    writeFileSync(join(crlf, "rubric.json"), TEXT.replace(/\n/g, "\r\n").replace(/\r\r/g, "\r"));
    const again = await loadRubric(crlf);
    if (again.kind !== "ok") throw new Error(`the CRLF copy is ${again.kind}`);
    expect(again.rubric.digest).toBe(digest);
  } finally {
    rmSync(crlf, { recursive: true, force: true });
  }

  // One changed character moves it, and the declared digest no longer matches.
  const flipped = copied((dir) => {
    const path = join(dir, "rubric.json");
    const text = readFileSync(path, "utf8").replace(
      "the code does what the plan says",
      "the code does what the plans says",
    );
    writeFileSync(path, text);
  });
  try {
    expect((await loadRubric(flipped)).kind).toBe("digest-mismatch");
  } finally {
    rmSync(flipped, { recursive: true, force: true });
  }
});

test("a missing key or the old zero digest is refused at load, with zero effect (R)", async () => {
  const unknown = copied((dir) => {
    const path = join(dir, "rubric.json");
    const document = JSON.parse(readFileSync(path, "utf8")) as { sha256: string };
    (document as Record<string, unknown>).threshold = 80;
    document.sha256 = "0".repeat(64);
    writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`);
  });
  try {
    expect((await loadRubric(unknown)).kind).toBe("invalid");
  } finally {
    rmSync(unknown, { recursive: true, force: true });
  }
  const zero = copied((dir) => {
    const path = join(dir, "rubric.json");
    const document = JSON.parse(readFileSync(path, "utf8")) as { sha256: string };
    document.sha256 = "0".repeat(64);
    writeFileSync(path, `${JSON.stringify(document, null, 2)}\n`);
  });
  try {
    const read = await loadRubric(zero);
    expect(read.kind).toBe("digest-mismatch");
    if (read.kind === "digest-mismatch") expect(read.declared).toBe("0".repeat(64));
  } finally {
    rmSync(zero, { recursive: true, force: true });
  }
});

test("the kernel accepts a score with the four keys and the digest, and refuses a missing key (R)", async () => {
  const read = await loadRubric(DIR);
  if (read.kind !== "ok") throw new Error(`the content rubric is ${read.kind}`);
  const rules = rubricRules(read.rubric);
  expect([...rules.categories].sort()).toEqual(["correctness", "safety", "scope", "tests"]);
  expect(rules.rubric_sha256).toBe(read.rubric.digest);
  const task = {
    schema_version: 1 as const,
    execution_id: "e-rubric",
    card_id: "c-1",
    generation: 1,
    stage: "build-review" as const,
    attempt: 1,
    candidate: "B" as const,
    issue: { number: 0, snapshot_sha256: "a".repeat(64) },
    repository: { base_sha: "b".repeat(40), expected_head_sha: "b".repeat(40) },
    profile: { name: "reviewer", sha256: "c".repeat(64) },
    inputs: [],
    feedback: [],
    limits: { deadline_seconds: 60 },
  };
  const categories = Object.fromEntries(
    [...rules.categories].map((key) => [key, { score: 4, evidence: "checked: path:1" }]),
  );
  const raw = (over: Record<string, unknown>): string =>
    JSON.stringify({
      schema_version: 1,
      execution_id: task.execution_id,
      stage: task.stage,
      summary: "ok",
      observed_head_sha: task.repository.expected_head_sha,
      inputs: [],
      status: "scored",
      candidate: "B",
      rubric_sha256: rules.rubric_sha256,
      categories,
      findings: [],
      ...over,
    });
  const parsed = parseResult(raw({}), task, rules) as ScoreResult;
  expect(parsed.status).toBe("scored");
  expect(Object.keys(parsed.categories).sort()).toEqual([
    "correctness",
    "safety",
    "scope",
    "tests",
  ]);
  const fewer = { ...categories } as Record<string, unknown>;
  delete fewer.safety;
  expect(() => parseResult(raw({ categories: fewer }), task, rules)).toThrow();
  const stale = raw({ rubric_sha256: "0".repeat(64) });
  expect(() => parseResult(stale, task, rules as ReviewRules)).toThrow();
});
