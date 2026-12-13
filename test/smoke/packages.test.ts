import { expect, test } from "bun:test";
import { specGates } from "@patrolworks/kernel";
import { ORCHESTRATOR_LAYER } from "@patrolworks/orchestrator";
import { run } from "@patrolworks/patrol";
import { parseConfig } from "@patrolworks/platform";
import { assertImportDirection } from "@patrolworks/testing";

test("each package exposes its public surface", () => {
  expect(typeof specGates).toBe("function");
  expect(ORCHESTRATOR_LAYER).toBe("orchestrator");
  expect(typeof parseConfig).toBe("function");
  expect(typeof assertImportDirection).toBe("function");
  expect(typeof run).toBe("function");
});
