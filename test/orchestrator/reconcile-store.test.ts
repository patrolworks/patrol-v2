import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BoardDataError,
  cardRow,
  insertCard,
  loopContext,
  MIGRATIONS,
  openStore,
  ReconcileError,
  record,
  StoreBoard,
  StoreRefusal,
  submit,
} from "@patrolworks/orchestrator";
import { systemClock } from "@patrolworks/platform";
import { FakeCi, FakeForge, FakeTurnRuntime, StaticHarness } from "@patrolworks/testing";

const temp = (): string => mkdtempSync(join(tmpdir(), "patrol-reconcile-"));

test("0002 migrates a populated 0001 database forward (T15)", () => {
  const dir = temp();
  const path = join(dir, "patrol.db");
  try {
    const raw = new Database(path, { create: true });
    raw.run(
      "create table schema_migrations (version integer primary key, name text not null, applied_at integer not null)",
    );
    const first = MIGRATIONS[0];
    if (first === undefined) throw new Error("the 0001 migration is missing");
    raw.exec(first.sql);
    raw
      .query("insert into schema_migrations (version, name, applied_at) values (1, '0001_init', 0)")
      .run();
    raw
      .query(
        "insert into cards (id, repo, title, state, stage, round, updated_at_ms, created_at_ms) values ('c1', 'r', 't', 'idle', 'spec', 0, 1, 1)",
      )
      .run();
    raw
      .query(
        "insert into rounds (id, card_id, state, lease_owner, lease_until, attempt, created_at_ms) values ('r1', 'c1', 'intent', null, null, 0, 1)",
      )
      .run();
    raw.close();

    const store = openStore(path, { nowMs: 2 });
    try {
      expect(store.q.all("select version from schema_migrations order by version")).toEqual([
        { version: 1 },
        { version: 2 },
        { version: 3 },
        { version: 4 },
      ]);
      expect(cardRow(store.q, "c1")?.brief).toBe("");
      expect(cardRow(store.q, "c1")?.base_sha).toBe("");
      expect(
        store.q.get<{ stage: string; slot: string; infra_retry: number }>(
          "select stage, slot, infra_retry from rounds where id = 'r1'",
        ),
      ).toEqual({
        stage: "spec",
        slot: "A",
        infra_retry: 0,
      });
      // The unique (card_id, stage, attempt) refuses a second round of the same stage attempt.
      expect(() =>
        store.q.run(
          "insert into rounds (id, card_id, state, lease_owner, lease_until, attempt, created_at_ms) values ('r2', 'c1', 'intent', null, null, 0, 2)",
        ),
      ).toThrow();
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the board reads deterministically through a read-only handle", async () => {
  const dir = temp();
  const path = join(dir, "patrol.db");
  try {
    const store = openStore(path, { nowMs: 1 });
    const base = "a".repeat(40);
    store.tx(() => {
      insertCard(store.q, {
        id: "b",
        repo: "/repo",
        title: "B",
        brief: "brief",
        base_sha: base,
        state: "idle",
        stage: "spec",
        created_at_ms: 1,
      });
      insertCard(store.q, {
        id: "a",
        repo: "/repo",
        title: "A",
        brief: "brief",
        base_sha: base,
        state: "blocked",
        stage: "plan",
        created_at_ms: 2,
      });
      record(store.q, "a", ["card.state", "decision.made"], 5);
    });
    store.close();

    const reader = openStore(path, { readonly: true });
    try {
      const board = new StoreBoard(reader.q);
      expect((await board.board()).map((card) => card.id)).toEqual(["a", "b"]);
      expect(await board.show("a")).toMatchObject({ state: "blocked", stage: "plan" });
      expect(await board.show("missing")).toBeNull();
      const events = await board.eventsSince(0);
      expect(events.map((event) => event.kind)).toEqual(["card.state", "decision.made"]);
      expect(await board.eventsSince(events[0]?.cursor ?? 0)).toHaveLength(1);
      expect(() => reader.q.run("update cards set title = 'x' where id = 'a'")).toThrow(
        StoreRefusal,
      );
      const writer = openStore(path, { nowMs: 2 });
      writer.q.run("update cards set stage = 'bogus' where id = 'a'");
      writer.close();
      await expect(board.board()).rejects.toBeInstanceOf(BoardDataError);
    } finally {
      reader.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the operator applies a request once and writes the brief once (C7)", () => {
  const dir = temp();
  const path = join(dir, "patrol.db");
  try {
    const store = openStore(path, { nowMs: 1 });
    const ctx = loopContext({
      store,
      runtime: new FakeTurnRuntime(),
      forge: new FakeForge(),
      ci: new FakeCi(),
      clock: systemClock,
      rules: { handoff: "automatic", max_review_attempts: 1 },
      repo: "/repo",
      profile: { name: "f1", sha256: "b".repeat(64) },
      rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
      harness: new StaticHarness("fake", ["true"]),
      home: dir,
      owner: "test",
    });
    const add = {
      kind: "add" as const,
      cardId: "c1",
      repo: "/repo",
      title: "T",
      brief: "the brief",
      baseSha: "a".repeat(40),
    };
    expect(submit(ctx, "req-1", add)).toMatchObject({ applied: true, cardId: "c1" });
    // The same id with a different payload returns the first result and changes nothing.
    const duplicate = submit(ctx, "req-1", { ...add, title: "other" });
    expect(duplicate).toMatchObject({ applied: false, cardId: "c1", status: "idle" });
    expect(cardRow(store.q, "c1")?.title).toBe("T");

    // A second write of the brief is refused; the first stays.
    expect(submit(ctx, "req-2", { kind: "start", cardId: "c1", brief: "other" })).toMatchObject({
      applied: true,
      status: "dispatch",
    });
    expect(cardRow(store.q, "c1")).toMatchObject({
      brief: "the brief",
      state: "dispatch",
      round: 1,
    });

    // An empty brief or base is a typed refusal before any worktree.
    submit(ctx, "req-3", { ...add, cardId: "c2", brief: "" });
    expect(() => submit(ctx, "req-4", { kind: "start", cardId: "c2" })).toThrow(ReconcileError);
    expect(cardRow(store.q, "c2")?.state).toBe("idle");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
