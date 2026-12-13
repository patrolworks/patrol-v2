import { expect, test } from "bun:test";
import { join } from "node:path";
import { INVALID_ARGUMENTS, USAGE, WITHHELD } from "@patrolworks/platform";
import { assertOutputBoundary } from "@patrolworks/testing";

test("only the output boundary writes to stdout or stderr", () => {
  expect(assertOutputBoundary(join(import.meta.dir, "..", ".."))).toEqual([]);
});

test("bootstrap and withheld messages are fixed literals", () => {
  expect(USAGE.startsWith("Usage: patrol [--help | --version]")).toBe(true);
  expect(USAGE).not.toContain("${");
  expect(INVALID_ARGUMENTS).toBe("patrol: invalid arguments");
  expect(WITHHELD).toBe("output withheld: secrets unavailable");
});
