import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ConsoleSink, writeInvalidArguments } from "@patrolworks/platform";
import { startApiServer } from "./api-server.ts";
import { doctorChecks, run } from "./cli.ts";

const packageJson = JSON.parse(
  readFileSync(join(import.meta.dir, "..", "..", "..", "package.json"), "utf8"),
) as { version?: unknown };
if (typeof packageJson.version !== "string") throw new Error("package.json has no version");
const version: string = packageJson.version;

const sink = new ConsoleSink();
const argv = process.argv.slice(2);

if (argv[0] === "serve") {
  if (argv.length !== 1) {
    writeInvalidArguments(sink);
    process.exit(2);
  }
  // The board reader is not wired here yet: its real implementation lands with F1b, so the board routes
  // answer 503 explicitly instead of pretending to serve data. Doctor checks run in-process.
  const started = await startApiServer(
    process.env.PATROL_API_TOKEN_FILE,
    process.env.PATROL_API_PORT,
    {
      doctor: () => doctorChecks(process.env.HOME ?? "", version),
    },
  );
  if (started.kind === "refused-environment") {
    sink.write("stderr", "refused: invalid api server environment\n");
    process.exit(1);
  }
  if (started.kind === "refused-token") {
    sink.write("stderr", `refused: api token ${started.tokenKind}\n`);
    process.exit(1);
  }
  sink.write("stdout", `listening 127.0.0.1:${started.handle.port}\n`);
  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    void started.handle.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
} else {
  process.exit(
    await run(argv, {
      home: process.env.HOME ?? "",
      cwd: process.cwd(),
      version: packageJson.version,
      sink,
      apiPort: process.env.PATROL_API_PORT,
    }),
  );
}
