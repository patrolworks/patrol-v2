import { expect, test } from "bun:test";
import { type GatePolicy, planGates, requirementIds, specGates } from "./gates.ts";

const policy: GatePolicy = {
  required_sections: ["Goal", "Requirements"],
  max_spec_bytes: 2000,
  max_plan_bytes: 4000,
};

const SPEC = `# Goal\nShip it.\n\n# Requirements\nR1: do the thing\nR2: and the other\n`;
const PLAN = `# Plan\nR1 and R2 here.\n\n### Task one, with a test\nIt has a test.\n`;

test("a complete spec and plan pass every F1 gate", () => {
  expect(requirementIds(SPEC)).toEqual(["R1", "R2"]);
  expect(specGates(SPEC, policy).every((gate) => gate.passed)).toBe(true);
  expect(planGates(PLAN, SPEC, policy).every((gate) => gate.passed)).toBe(true);
});

test("each gate fails on its injected defect", () => {
  const missingSection = specGates(SPEC.replace("# Goal", "# Nope"), policy).find(
    (gate) => gate.id === "required_sections",
  );
  expect(missingSection?.passed).toBe(false);

  const noRequirement = specGates("# Goal\n# Requirements\ntext\n", policy).find(
    (gate) => gate.id === "requirement_ids",
  );
  expect(noRequirement?.passed).toBe(false);

  const tooLarge = specGates(`${SPEC}${"x".repeat(3000)}`, policy).find(
    (gate) => gate.id === "max_size",
  );
  expect(tooLarge?.passed).toBe(false);

  const uncovered = planGates("# Plan\nonly R1\n\n### Task with a test\n", SPEC, policy).find(
    (gate) => gate.id === "requirements_covered",
  );
  expect(uncovered?.passed).toBe(false);

  const untested = planGates("# Plan\nR1 R2\n\n### Task without a check\n", SPEC, policy).find(
    (gate) => gate.id === "tasks_have_tests",
  );
  expect(untested?.passed).toBe(false);

  const headingOnly = planGates("# Plan\nR1 R2\n\n### Task: skip tests\n", SPEC, policy).find(
    (gate) => gate.id === "tasks_have_tests",
  );
  expect(headingOnly?.passed).toBe(false);

  expect(specGates("", policy).some((gate) => !gate.passed)).toBe(true);
  expect(planGates("", "", policy).some((gate) => !gate.passed)).toBe(true);
});
