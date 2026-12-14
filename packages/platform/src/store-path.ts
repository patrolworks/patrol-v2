import { join } from "node:path";

/**
 * The one default store path of an installation (C3). `patrol run` writes it and `patrol serve` reads it, so with
 * `PATROL_DB` unset the board shows what the run recorded: two defaults would be two stores, and a card written by one
 * would be invisible to the other.
 *
 * The name is `patrol.db`: the installation's store, not a file per command. The directory is the installation's data
 * path, created by the writer.
 */
export function defaultStorePath(home: string): string {
  return join(home, ".local", "share", "patrol", "patrol.db");
}

/** The environment the resolver reads: the operator's one override, named once. */
export type StorePathEnv = { PATROL_DB?: string | undefined; [key: string]: string | undefined };

/**
 * The store a command must use: `PATROL_DB` when the operator set it, the installation's default otherwise. **One**
 * resolver, used by the run's writer and by the daemon's reader, so an override cannot apply to one and not the other —
 * which is the second half of C3: with `PATROL_DB` set, a run and a board that disagreed were two stores again.
 */
export function resolveStorePath(home: string, env: StorePathEnv): string {
  const override = env.PATROL_DB?.trim() ?? "";
  return override === "" ? defaultStorePath(home) : override;
}
