import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentRuntime,
  DisabledRuntime,
  openStore,
  type Store,
  StoreBoard,
} from "@patrolworks/orchestrator";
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
/**
 * The runtime the composition root would run a card with. The reconcile loop is not wired yet (#26), so the root
 * composes the off switch; `doctor` reports its mode, and it says `no` until the real runtime lands here. The check
 * takes this value, never a literal, so it can fail (issue #38, R1).
 */
const runtime = new DisabledRuntime();
const deps: { home: string; cwd: string; version: string; mode: AgentRuntime["mode"] } = {
  home: process.env.HOME ?? "",
  cwd: process.cwd(),
  version,
  mode: runtime.mode,
};

if (argv[0] === "serve") {
  if (argv.length !== 1) {
    writeInvalidArguments(sink);
    process.exit(2);
  }
  // The daemon is the store's one writer: it opens the writer (which migrates), then a read-only handle for the
  // board. Both close on shutdown; the board routes read only through the read-only handle (B5, T11).
  const database =
    process.env.PATROL_DB ?? join(process.env.HOME ?? "", ".local", "share", "patrol", "patrol.db");
  let writer: Store;
  let reader: Store;
  try {
    writer = openStore(database, { nowMs: Date.now() });
    reader = openStore(database, { readonly: true });
  } catch {
    sink.write("stderr", "refused: the store could not be opened\n");
    process.exit(1);
  }
  const board = new StoreBoard(reader.q);
  const started = await startApiServer(
    process.env.PATROL_API_TOKEN_FILE,
    process.env.PATROL_API_PORT,
    {
      doctor: () => doctorChecks(deps),
      board,
    },
  );
  if (started.kind === "refused-environment") {
    writer.close();
    reader.close();
    sink.write("stderr", "refused: invalid api server environment\n");
    process.exit(1);
  }
  if (started.kind === "refused-token") {
    writer.close();
    reader.close();
    sink.write("stderr", `refused: api token ${started.tokenKind}\n`);
    process.exit(1);
  }
  sink.write("stdout", `listening 127.0.0.1:${started.handle.port}\n`);
  let stopping = false;
  const shutdown = (): void => {
    if (stopping) return;
    stopping = true;
    void started.handle.stop().then(
      () => {
        writer.close();
        reader.close();
        process.exit(0);
      },
      () => process.exit(1),
    );
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
} else {
  process.exit(await run(argv, { ...deps, sink, apiPort: process.env.PATROL_API_PORT }));
}
