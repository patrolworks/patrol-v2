import { expect, test } from "bun:test";
import { join } from "node:path";
import { sourceFiles } from "@patrolworks/testing";

/** The line limit ported from omni's host fitness; a product file that grows past it is split, not merged. */
test("product source files stay under 600 lines", () => {
  const files = sourceFiles(join(import.meta.dir, "..", ".."));
  expect(files.length).toBeGreaterThan(0);
  for (const { path, text } of files) {
    const lines = text.split("\n");
    const count = lines.at(-1) === "" ? lines.length - 1 : lines.length;
    expect(`${path}: ${count}`).toBe(`${path}: ${count <= 600 ? count : "over 600"}`);
  }
});
