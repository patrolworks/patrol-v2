import { existsSync, readFileSync, writeFileSync } from "node:fs";

const mode = process.env.PATROL_FAKE_MODE ?? "happy";
if (process.env.PATROL_PID_FILE) writeFileSync(process.env.PATROL_PID_FILE, String(process.pid));

writeFileSync(".patrol/turn.log", `fake-harness: ${mode}\n`);
if (mode === "ignore-term") process.on("SIGTERM", () => {});
if (mode === "slow" || mode === "ignore-term") {
  for (;;) await Bun.sleep(1000);
}
if (mode === "no-result") process.exit(0);
if (mode === "bad-result") {
  writeFileSync(".patrol/result.json", "{not json");
  process.exit(0);
}

type Task = {
  schema_version?: number;
  execution_id: string;
  stage: string;
  candidate: string;
  inputs: { kind: string; id: string; sha256: string }[];
  repository: { base_sha: string; expected_head_sha: string };
};

const task = JSON.parse(readFileSync(".patrol/task.json", "utf8")) as Task | { cardId?: string };
const envelope = (value: unknown): value is Task =>
  typeof value === "object" &&
  value !== null &&
  (value as Task).schema_version === 1 &&
  typeof (value as Task).stage === "string" &&
  Array.isArray((value as Task).inputs) &&
  typeof (value as Task).repository === "object";

const head = (): string => {
  const done = Bun.spawnSync(["git", "rev-parse", "HEAD"], { stdout: "pipe", stderr: "pipe" });
  if (done.exitCode === 0) return done.stdout.toString().trim();
  return envelope(task) ? task.repository.expected_head_sha : "0".repeat(40);
};

if (!envelope(task)) {
  // The F1b1 single-turn tests drive the harness with an arbitrary task: keep their result shape.
  writeFileSync(
    ".patrol/result.json",
    `${JSON.stringify({ status: "done", card: (task as { cardId?: string }).cardId ?? null, home: process.env.HOME ?? null })}\n`,
  );
  writeFileSync("out.txt", "built\n");
  process.exit(0);
}

const outputs: Record<string, { kind: string; filename: string }[]> = {
  spec: [{ kind: "spec", filename: "spec.md" }],
  plan: [{ kind: "plan", filename: "plan.md" }],
  build: [
    { kind: "patch", filename: "changes.patch.txt" },
    { kind: "build-report", filename: "build-report.md" },
  ],
};

// `repair-gate`: the first spec omits the required `## Problem` heading, the repaired one carries it, so the case proves
// a gate refusal is repaired like a parser refusal.
if (task.stage === "spec" && mode !== "missing-output") {
  const withoutProblem = mode === "repair-gate" && !existsSync(".patrol/repair.json");
  writeFileSync(
    "spec.md",
    [
      "# Spec",
      "",
      ...(withoutProblem ? [] : ["## Problem", "The card must run end to end.", ""]),
      "## Requirements",
      "R1: every transition is recorded on the board.",
      "",
    ].join("\n"),
  );
}
if (task.stage === "plan") {
  writeFileSync(
    "plan.md",
    [
      "# Plan",
      "",
      "## Approach",
      "R1 becomes one task with a test.",
      "",
      "### Task: record the transitions",
      "A test proves the event sequence.",
      "",
    ].join("\n"),
  );
}
if (task.stage === "build") {
  writeFileSync("changes.patch.txt", "diff --git a/out.txt b/out.txt\n+built\n");
  writeFileSync("build-report.md", "# Build\n\nThe fake build passed its test.\n");
  writeFileSync("out.txt", "built\n");
}

if (task.stage.endsWith("-review")) {
  const rubric = JSON.parse(readFileSync(".patrol/rubric.json", "utf8")) as {
    categories: string[] | Record<string, Record<string, unknown>>;
    sha256: string;
  };
  // `PATROL_FAKE_RUBRIC=full`: the reviewer received the whole rubric, criteria included (brief R), not just the keys.
  if (process.env.PATROL_FAKE_RUBRIC === "full") {
    if (Array.isArray(rubric.categories)) process.exit(42);
    for (const category of Object.values(rubric.categories))
      if (
        typeof category !== "object" ||
        category === null ||
        !("stages" in category) ||
        !("scale" in category)
      )
        process.exit(42);
  }
  const names = Array.isArray(rubric.categories)
    ? rubric.categories
    : Object.keys(rubric.categories);
  // `reject-once`: the first review of a stage scores one category below the bar, the rework passes. Used to prove the
  // composition root's second review attempt (rules.max_review_attempts), not a rubric change.
  // The marker lives outside the sandbox: each turn gets a fresh one, so a sandbox file could never remember the
  // rejection. `PATROL_FAKE_STATE` names a directory the test owns.
  const stateDir = process.env.PATROL_FAKE_STATE ?? "";
  const marker = stateDir === "" ? "" : `${stateDir}/rejected-${task.stage}`;
  const rejected = mode === "reject-once" && marker !== "" && !existsSync(marker);
  if (rejected) writeFileSync(marker, "1");
  const categories = Object.fromEntries(
    names.map((name, index) => [
      name,
      {
        score: rejected && index === names.length - 1 ? 3 : 4,
        evidence: "the fake review read it",
      },
    ]),
  );
  writeFileSync(
    ".patrol/result.json",
    `${JSON.stringify({
      schema_version: 1,
      execution_id: task.execution_id,
      stage: task.stage,
      summary: "the fake reviewer approved",
      observed_head_sha: head(),
      inputs: task.inputs,
      status: "scored",
      candidate: task.candidate,
      rubric_sha256: rubric.sha256,
      categories,
      findings: [],
    })}\n`,
  );
} else {
  writeFileSync(
    ".patrol/result.json",
    `${JSON.stringify({
      schema_version: 1,
      execution_id: task.execution_id,
      stage: task.stage,
      summary: `the fake ${task.stage} producer wrote its outputs`,
      observed_head_sha: head(),
      inputs: task.inputs,
      status: "succeeded",
      outputs:
        mode === "repair" && task.stage === "spec" && !existsSync(".patrol/repair.json")
          ? []
          : (outputs[task.stage] ?? []),
      ...(task.stage === "plan" ? { scope: ["src"] } : {}),
    })}\n`,
  );
}
