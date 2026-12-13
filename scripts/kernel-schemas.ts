import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SCHEMA_FILES, schemaText } from "@patrolworks/kernel";

/** Writes the committed JSON schemas from the kernel's Zod source of truth; the drift test compares them. */
const dir = join(import.meta.dir, "..", "packages", "kernel", "schemas");
mkdirSync(dir, { recursive: true });
for (const name of Object.keys(SCHEMA_FILES) as (keyof typeof SCHEMA_FILES)[]) {
  const path = join(dir, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, schemaText(name));
  process.stdout.write(`wrote ${path}\n`);
}
