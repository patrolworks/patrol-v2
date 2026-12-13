import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ConsoleSink } from "@patrolworks/platform";
import { run } from "./cli.ts";

const packageJson = JSON.parse(
  readFileSync(join(import.meta.dir, "..", "..", "..", "package.json"), "utf8"),
) as { version?: unknown };
if (typeof packageJson.version !== "string") throw new Error("package.json has no version");

const sink = new ConsoleSink();
process.exit(
  await run(process.argv.slice(2), {
    home: process.env.HOME ?? "",
    cwd: process.cwd(),
    version: packageJson.version,
    sink,
  }),
);
