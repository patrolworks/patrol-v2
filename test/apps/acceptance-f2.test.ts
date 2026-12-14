import { expect, test } from "bun:test";
import { F2_STEPS, runF2Acceptance } from "../../scripts/acceptance-f2.ts";

test("every F2 matrix line is a named red step today (A0)", () => {
  expect(F2_STEPS.map((step) => step.id)).toEqual([
    "A1a",
    "A1b",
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
  const report = runF2Acceptance();
  expect(report.ok).toBe(false);
  expect(report.results).toHaveLength(F2_STEPS.length);
  for (const result of report.results) {
    expect(result.green).toBe(false);
    expect(result.reason.startsWith("red:")).toBe(true);
  }
});

test("a green claim without result and negative-proof evidence stays red (A0)", () => {
  const report = runF2Acceptance([
    {
      id: "noop",
      title: "no-op",
      demo: "none",
      expected: "none",
      negativeProof: "none",
      prerequisites: "none",
      check: () => ({ ok: true, observed: "", negative: "", reason: "green" }),
    },
  ]);
  expect(report.ok).toBe(false);
  expect(report.results[0]?.reason).toBe(
    "red: green claimed without result and negative-proof evidence",
  );
});
