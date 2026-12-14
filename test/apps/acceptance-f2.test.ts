import { expect, test } from "bun:test";
import { F2_STEPS, runF2Acceptance } from "../../scripts/acceptance-f2.ts";

test("the implemented F2 lines are green and the others are red (A1a/A1b/R + A4a/A4b + C1/C2)", async () => {
  expect(F2_STEPS.map((step) => step.id)).toEqual([
    "A1a",
    "A1b",
    "R",
    "A5",
    "A2",
    "A3",
    "A4a",
    "A4b",
    "A6",
    "C1",
    "C2",
    "C3",
  ]);
  const report = await runF2Acceptance();
  expect(report.ok).toBe(false);
  expect(report.results).toHaveLength(F2_STEPS.length);
  for (const result of report.results) {
    // A2 is implemented: the problems contract, the record and the replay rule are green.
    // C1 (api-token carry-over), C2 (the repair budget) and C3 (the single store) are implemented, each with a real step
    // check: the merge keeps the union, not one side of it.
    if (["A1a", "A1b", "R", "A4a", "A4b", "A2", "A3", "A6", "C1", "C2", "C3"].includes(result.id)) {
      expect(result.green).toBe(true);
    } else {
      expect(result.green).toBe(false);
      expect(result.reason.startsWith("red:")).toBe(true);
    }
  }
});

test("a green claim without result and negative-proof evidence stays red (A0)", async () => {
  const report = await runF2Acceptance([
    {
      id: "noop",
      title: "no-op",
      demo: "none",
      expected: "none",
      negativeProof: "none",
      prerequisites: "none",
      check: async () => ({ ok: true, observed: "", negative: "", reason: "green" }),
    },
  ]);
  expect(report.ok).toBe(false);
  expect(report.results[0]?.reason).toBe(
    "red: green claimed without result and negative-proof evidence",
  );
});

test("only the step with full evidence flips green (A0)", async () => {
  const report = await runF2Acceptance(
    F2_STEPS.map((step) =>
      step.id === "A2"
        ? {
            ...step,
            check: async () => ({
              ok: true,
              observed: "replay added no occurrence",
              negative: "second occurrence marked not_delivered",
              reason: "green",
            }),
          }
        : step,
    ),
  );
  expect(report.ok).toBe(false);
  for (const result of report.results) {
    // The implemented lines are green from their real checks; the flip under test is A2's alone.
    expect(result.green).toBe(
      ["A1a", "A1b", "R", "A4a", "A4b", "A3", "A6", "C1", "C2", "C3"].includes(result.id) ||
        result.id === "A2",
    );
  }
});
