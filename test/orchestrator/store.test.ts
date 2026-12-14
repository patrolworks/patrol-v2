import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, StoreRefusal } from "@patrolworks/orchestrator";
import { openTestStore } from "@patrolworks/testing";

const temp = () => mkdtempSync(join(tmpdir(), "patrol-store-"));

const card = (id: string) => [id, "patrolworks/patrol", "a card", "idle", "spec", 0, 1000, 1000];

test("open secures the paths, migrates once and sets the declared pragmas", () => {
  const dir = temp();
  const path = join(dir, "patrol.db");
  try {
    const store = openStore(path, { nowMs: 1000 });
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(store.q.get<{ journal_mode: string }>("PRAGMA journal_mode")?.journal_mode).toBe("wal");
    expect(store.q.get<{ timeout: number }>("PRAGMA busy_timeout")?.timeout).toBe(5000);
    expect(store.q.all<{ version: number }>("select version from schema_migrations")).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
    ]);
    store.close();
    const again = openStore(path, { nowMs: 2000 });
    expect(again.q.all<{ version: number }>("select version from schema_migrations")).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
    ]);
    again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a transaction rolls back on failure and a retry succeeds", () => {
  // One disposable, migrated database per test (ADR 0001, the testing row): `openTestStore` owns the directory.
  const { store, dir, close } = openTestStore();
  try {
    expect(() =>
      store.tx(() => {
        store.q.run(
          "insert into cards (id, repo, title, state, stage, round, updated_at_ms, created_at_ms) values (?, ?, ?, ?, ?, ?, ?, ?)",
          ...card("c1"),
        );
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(store.q.get("select id from cards where id = 'c1'")).toBeNull();
    store.tx(() =>
      store.q.run(
        "insert into cards (id, repo, title, state, stage, round, updated_at_ms, created_at_ms) values (?, ?, ?, ?, ?, ?, ?, ?)",
        ...card("c1"),
      ),
    );
    expect(store.q.get("select id from cards where id = 'c1'")).not.toBeNull();
  } finally {
    close();
    expect(existsSync(dir)).toBe(false);
  }
});

test("a transaction refuses a thenable and changes nothing", () => {
  const dir = temp();
  try {
    const store = openStore(join(dir, "p.db"));
    const failure = (() => {
      try {
        store.tx(() => Promise.resolve(1));
        return null;
      } catch (error) {
        return error as StoreRefusal;
      }
    })();
    expect(failure?.code).toBe("sync");
    expect(store.q.get("select id from cards")).toBeNull();
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the read-only handle refuses a write and never creates or migrates", () => {
  const dir = temp();
  const path = join(dir, "p.db");
  try {
    const writer = openStore(path);
    writer.close();
    const reader = openStore(path, { readonly: true });
    const failure = (() => {
      try {
        reader.q.run("delete from cards");
        return null;
      } catch (error) {
        return error as StoreRefusal;
      }
    })();
    expect(failure?.code).toBe("read-only");
    reader.close();
    const missing = join(dir, "absent.db");
    expect(() => openStore(missing, { readonly: true })).toThrow(StoreRefusal);
    expect(existsSync(missing)).toBe(false);
    writer.close();
    const closed = (() => {
      try {
        writer.q.run("delete from cards");
        return null;
      } catch (error) {
        return error as StoreRefusal;
      }
    })();
    expect(closed?.code).toBe("closed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the backup is private from creation, refuses an existing destination and restores", () => {
  const dir = temp();
  try {
    const store = openStore(join(dir, "p.db"));
    store.tx(() =>
      store.q.run(
        "insert into cards (id, repo, title, state, stage, round, updated_at_ms, created_at_ms) values (?, ?, ?, ?, ?, ?, ?, ?)",
        ...card("c1"),
      ),
    );
    const backup = join(dir, "backup.db");
    store.backup(backup);
    expect(statSync(backup).mode & 0o777).toBe(0o600);
    const second = (() => {
      try {
        store.backup(backup);
        return null;
      } catch (error) {
        return error as StoreRefusal;
      }
    })();
    expect(second?.code).toBe("backup-exists");
    store.close();
    const restored = openStore(backup, { readonly: true });
    expect(restored.q.get("select id from cards where id = 'c1'")).not.toBeNull();
    restored.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a claim is exclusive, a reclaim fences the old owner, and only the owner renews", () => {
  const dir = temp();
  try {
    const store = openStore(join(dir, "p.db"));
    store.tx(() => {
      store.q.run(
        "insert into cards (id, repo, title, state, stage, round, updated_at_ms, created_at_ms) values (?, ?, ?, ?, ?, ?, ?, ?)",
        ...card("c1"),
      );
      store.q.run(
        "insert into rounds (id, card_id, state, created_at_ms) values ('r1', 'c1', 'pending', 1000)",
      );
    });
    expect(store.claimRound("r1", "A", 100, 1000)).toEqual({
      round: "r1",
      owner: "A",
      until: 1100,
    });
    expect(store.claimRound("r1", "B", 100, 1050)).toBeNull();
    expect(store.claimRound("r1", "B", 100, 1200)).toEqual({
      round: "r1",
      owner: "B",
      until: 1300,
    });
    expect(store.renewLease("r1", "A", 100, 1210)).toBe(false);
    expect(store.renewLease("r1", "B", 100, 1210)).toBe(true);
    expect(store.releaseLease("r1", "A")).toBe(false);
    expect(store.releaseLease("r1", "B")).toBe(true);
    store.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
