import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO = join(import.meta.dir, "..", "..");
const HARNESS = join(REPO, "scripts/acceptance/harness.ts");

/**
 * #42: the acceptance instrument is a consumer of the packages, never a second entry into their internals. A relative
 * path that climbs into `packages/` or `apps/` silently re-couples the script to a file name, and a rename inside a
 * package breaks the instrument without a failing test.
 */
test("the acceptance instrument imports the public surface, never a path into packages/ or apps/ (#42)", () => {
  const text = readFileSync(HARNESS, "utf8");
  const relativeIntoTrees = [
    ...text.matchAll(/from\s+["'](?<spec>[^"']*\/packages\/[^"']*|[^"']*\/apps\/[^"']*)["']/g),
  ]
    .map((match) => match.groups?.spec ?? "")
    .filter((spec) => spec.startsWith("."));
  expect(relativeIntoTrees).toEqual([]);
  // The controls: the public entry points are what it imports instead.
  expect(text).toContain('from "@patrolworks/orchestrator"');
  expect(text).toContain('from "@patrolworks/platform"');
});
