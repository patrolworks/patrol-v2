import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertLineLimit } from "@patrolworks/testing";

/** The line limit ported from omni's host fitness; a product file that grows past it is split, not merged. */
test("the live product tree is under 600 lines and its scan has no errors", () => {
  expect(assertLineLimit(join(import.meta.dir, "..", ".."))).toEqual([]);
});

test("a 601-line product file fails the limit, and 600 passes", () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-fitness-"));
  try {
    mkdirSync(join(root, "packages/kernel/src"), { recursive: true });
    writeFileSync(join(root, "packages/kernel/package.json"), '{"name":"k","private":true}');
    const body = (lines: number): string => `${"const x = 1;\n".repeat(lines - 1)}\n`;
    writeFileSync(join(root, "packages/kernel/src/big.ts"), body(601));
    expect(assertLineLimit(root).join(" ")).toContain("big.ts: 601 lines");
    writeFileSync(join(root, "packages/kernel/src/big.ts"), body(600));
    expect(assertLineLimit(root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a scan error fails the line-limit guard, distinct from the 601-line proof", () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-fitness-scan-"));
  const { chmodSync } = require("node:fs") as typeof import("node:fs");
  try {
    mkdirSync(join(root, "packages/kernel/src"), { recursive: true });
    writeFileSync(join(root, "packages/kernel/package.json"), '{"name":"k","private":true}');
    writeFileSync(join(root, "packages/kernel/src/index.ts"), 'export const K = "kernel";\n');
    chmodSync(join(root, "packages/kernel/src"), 0o000);
    expect(assertLineLimit(root).join(" ")).toContain("packages/kernel/src");
  } finally {
    chmodSync(join(root, "packages/kernel/src"), 0o755);
    rmSync(root, { recursive: true, force: true });
  }
});
