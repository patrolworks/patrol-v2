import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type BoardReader,
  openStore,
  type Store,
  type TurnRuntime,
} from "@patrolworks/orchestrator";
import { FakeBoardReader } from "./fakes/board.ts";
import { FakeTurnRuntime } from "./fakes/turn-runtime.ts";

/** The F1 world: a disposable migrated SQLite store, the fake board, the fake turn runtime and a workspace. */
export type World = {
  dir: string;
  workspace: string;
  store: Store;
  board: BoardReader;
  runtime: TurnRuntime;
};

export async function createWorld(
  overrides: Partial<Pick<World, "board" | "runtime">> = {},
): Promise<World> {
  const dir = mkdtempSync(join(tmpdir(), "patrol-world-"));
  const workspace = join(dir, "workspace");
  mkdirSync(workspace, { recursive: true, mode: 0o700 });
  const store = openStore(join(dir, "patrol.db"), { nowMs: 0 });
  return {
    dir,
    workspace,
    store,
    board: overrides.board ?? new FakeBoardReader(),
    runtime: overrides.runtime ?? new FakeTurnRuntime(),
  };
}

export async function disposeWorld(world: World): Promise<void> {
  world.store.close();
  rmSync(world.dir, { recursive: true, force: true });
}
