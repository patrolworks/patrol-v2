import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertNoSwallowedCatch } from "@patrolworks/testing";

function tree(text: string): string {
  const root = mkdtempSync(join(tmpdir(), "patrol-catch-"));
  mkdirSync(join(root, "packages/platform/src"), { recursive: true });
  writeFileSync(join(root, "packages/platform/package.json"), '{"name":"p","private":true}');
  writeFileSync(join(root, "packages/platform/src/index.ts"), text);
  return root;
}

test("the three swallowed shapes fail the guard", () => {
  for (const text of [
    "promise.catch(() => {});\n",
    "try { x(); } catch {}\n",
    "try { x(); } catch { // not a package\n}\n",
    "try { x(); } catch { continue; }\n",
    "try { x(); } catch { return; }\n",
    "try { x(); } catch { return false; }\n",
  ]) {
    const root = tree(text);
    try {
      expect(assertNoSwallowedCatch(root).length).toBeGreaterThan(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("a typed catch is not a swallowed failure", () => {
  const root = tree('try { x(); } catch { return { kind: "failure" }; }\n');
  try {
    expect(assertNoSwallowedCatch(root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
