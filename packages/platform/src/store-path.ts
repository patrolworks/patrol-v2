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
