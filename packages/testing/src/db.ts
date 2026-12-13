import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, type Store } from "@patrolworks/orchestrator";

/** One disposable, migrated SQLite store per test; the directory is removed on close. */
export type TestStore = {
  store: Store;
  path: string;
  dir: string;
  close(): void;
};

export function openTestStore(options: { nowMs?: number; prefix?: string } = {}): TestStore {
  const dir = mkdtempSync(join(tmpdir(), options.prefix ?? "patrol-test-db-"));
  const path = join(dir, "patrol.db");
  const store = openStore(path, { nowMs: options.nowMs ?? 0 });
  return {
    store,
    path,
    dir,
    close() {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

export function withTestStore<T>(use: (ctx: TestStore) => T, options: { nowMs?: number } = {}): T {
  const handle = openTestStore(options);
  try {
    return use(handle);
  } finally {
    handle.close();
  }
}
