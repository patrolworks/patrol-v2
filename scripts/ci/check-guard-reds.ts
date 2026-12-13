/**
 * Every guard of the tree has its red case, and the set is enumerated in one place (T18).
 *
 * Discovers the guards — every `export function assert*` of packages/testing/src/guards.ts and every
 * scripts/ci/check-*.ts — and compares them with scripts/ci/guard-registry.ts. Fails when a discovered guard has no
 * entry, when an entry names a guard that no longer exists, when an entry has no red case, or when a named case is
 * not in the test file it names. A renamed case therefore fails until the registry names it again.
 *
 * Usage: bun scripts/ci/check-guard-reds.ts [repository root]
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { argv, exit } from "node:process";
import { GUARDS } from "./guard-registry.ts";

const root = argv[2] ?? ".";
const GUARD_MODULE = "packages/testing/src/guards.ts";
const CHECKS = "scripts/ci";
const EXPORTED = /^export function (?<name>assert[A-Za-z0-9_]+)/gm;

/** Every guard the tree holds, by the name the registry uses. */
function discovered(): string[] {
  const found: string[] = [];
  const module = join(root, GUARD_MODULE);
  if (!existsSync(module)) found.push(`${GUARD_MODULE}: missing`);
  else
    for (const match of readFileSync(module, "utf8").matchAll(EXPORTED))
      found.push(match.groups?.name as string);
  const directory = join(root, CHECKS);
  if (!existsSync(directory)) found.push(`${CHECKS}: missing`);
  else
    for (const name of readdirSync(directory).sort())
      if (name.startsWith("check-") && name.endsWith(".ts")) found.push(`${CHECKS}/${name}`);
  return found;
}

function main(): number {
  const errors: string[] = [];
  const guards = discovered();
  const registered = new Map(GUARDS.map((guard) => [guard.guard, guard]));
  for (const guard of guards) {
    if (guard.includes(": missing")) {
      errors.push(`guard reds: ${guard}`);
      continue;
    }
    if (!registered.has(guard))
      errors.push(`guard reds: '${guard}' has no red case; add it to ${CHECKS}/guard-registry.ts`);
  }
  for (const guard of registered.keys())
    if (!guards.includes(guard))
      errors.push(`guard reds: '${guard}' is registered but is not a guard of the tree`);
  let cases = 0;
  for (const guard of GUARDS) {
    if (guard.reds.length === 0) errors.push(`guard reds: '${guard.guard}' has no red case`);
    for (const red of guard.reds) {
      cases += 1;
      const file = join(root, red.file);
      if (!existsSync(file)) {
        errors.push(`guard reds: '${guard.guard}' names ${red.file}, which does not exist`);
        continue;
      }
      if (!readFileSync(file, "utf8").includes(red.case))
        errors.push(
          `guard reds: '${guard.guard}' names the case '${red.case}', absent from ${red.file}`,
        );
    }
  }
  for (const error of errors) console.log(error);
  console.log(`guard reds: ${guards.length} guards, ${cases} red cases, ${errors.length} errors`);
  return errors.length > 0 ? 1 : 0;
}

exit(main());
