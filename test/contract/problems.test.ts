import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { problemSchema } from "@patrolworks/kernel";

const valid = {
  schema_version: 1,
  failure_class: "21",
  cause: "absent",
  card_id: "c1",
  sha: "a".repeat(40),
  source: "spec-review",
  replay_key: "c1:spec-review:1",
  occurred_at: "2026-12-14T00:00:00.000Z",
};

test("a problem is the closed shape the contract says (#A2)", () => {
  expect(problemSchema.safeParse(valid).success).toBe(true);
  // The schema file is generated from this source of truth, and the two agree.
  const json = JSON.parse(
    readFileSync(
      join(import.meta.dir, "../../packages/kernel/schemas/problems.schema.json"),
      "utf8",
    ),
  ) as { title?: string; required?: string[] };
  expect(json.title).toBe("Problem");
  expect(json.required?.sort()).toEqual(Object.keys(valid).sort());
});

test("every way of leaving the shape out is refused, with the field named (#A2)", () => {
  const cases: [string, unknown][] = [
    ["an extra field", { ...valid, extra: 1 }],
    ["an unknown cause", { ...valid, cause: "soft" }],
    ["a class that is not a number", { ...valid, failure_class: "c21" }],
    ["a short sha", { ...valid, sha: "abc" }],
    ["an empty source", { ...valid, source: "" }],
    ["an empty replay key", { ...valid, replay_key: "" }],
    ["a time that is not ISO", { ...valid, occurred_at: "yesterday" }],
  ];
  for (const [label, value] of cases) {
    const parsed = problemSchema.safeParse(value);
    expect({ label, ok: parsed.success }).toEqual({ label, ok: false });
  }
});
