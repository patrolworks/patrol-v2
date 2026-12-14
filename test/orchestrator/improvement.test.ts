import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { improvementCardSchema } from "@patrolworks/kernel";
import {
  enqueueImprovement,
  improvementCards,
  openStore,
  problemsOfClass,
  recordOccurrence,
} from "@patrolworks/orchestrator";

const at = "2026-12-14T00:00:00.000Z";
const occurrence = (failureClass: string, replayKey: string) => ({
  failure_class: failureClass,
  card_id: "c1",
  sha: null,
  source: "gate",
  replay_key: replayKey,
  occurred_at: at,
});

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "patrol-a3-"));
  const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
  return {
    store,
    dir,
    cleanup: () => {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const deliver = (store: ReturnType<typeof rig>["store"], input: ReturnType<typeof occurrence>) =>
  store.tx(() => recordOccurrence(store.q, input));

test("1: the first occurrence of a class produces no card (#A3)", () => {
  const r = rig();
  try {
    const first = deliver(r.store, occurrence("21", "x:1"));
    expect(first.cause).toBe("absent");
    expect(first.card).toBeNull();
    expect(improvementCards(r.store.q)).toEqual([]);
  } finally {
    r.cleanup();
  }
});

test("2: the repeat is not_delivered and produces exactly one queued card (#A3)", () => {
  const r = rig();
  try {
    deliver(r.store, occurrence("21", "x:1"));
    const repeat = deliver(r.store, occurrence("21", "x:2"));
    expect(repeat.cause).toBe("not_delivered");
    const cards = improvementCards(r.store.q);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ failure_class: "21", status: "queued", id: "x:2" });
  } finally {
    r.cleanup();
  }
});

test("3: delivering the same repeat twice adds no card (#A3's frozen negative proof)", () => {
  const r = rig();
  try {
    deliver(r.store, occurrence("21", "x:1"));
    deliver(r.store, occurrence("21", "x:2"));
    const again = deliver(r.store, occurrence("21", "x:2"));
    expect(again.outcome).toBe("replay");
    expect(again.card).toBeNull();
    expect(improvementCards(r.store.q)).toHaveLength(1);
  } finally {
    r.cleanup();
  }
});

test("4: a third distinct occurrence of the class adds no second card (#A3)", () => {
  const r = rig();
  try {
    deliver(r.store, occurrence("21", "x:1"));
    deliver(r.store, occurrence("21", "x:2"));
    deliver(r.store, occurrence("21", "x:3"));
    expect(improvementCards(r.store.q)).toHaveLength(1);
  } finally {
    r.cleanup();
  }
});

test("5: two classes each repeated produce two cards (#A3)", () => {
  const r = rig();
  try {
    for (const [failureClass, key] of [
      ["21", "a"],
      ["17", "b"],
    ] as const) {
      deliver(r.store, occurrence(failureClass, `${key}:1`));
      deliver(r.store, occurrence(failureClass, `${key}:2`));
    }
    expect(improvementCards(r.store.q).map((card) => card.failure_class)).toEqual(["21", "17"]);
  } finally {
    r.cleanup();
  }
});

test("6: a failure of the card insert itself rolls the occurrence back, and the retry gives one of each (#A3)", () => {
  const r = rig();
  try {
    deliver(r.store, occurrence("21", "x:1"));
    // The failure is the card's own insert, raised by the database: an enqueue wrapped in try/catch cannot hide it, and
    // the occurrence must go with it because they share one transaction.
    r.store.q.run(
      "create trigger a3_inject before insert on improvement_cards begin select raise(abort, 'injected card failure'); end",
    );
    try {
      expect(() => deliver(r.store, occurrence("21", "x:2"))).toThrow(/injected card failure/);
    } finally {
      r.store.q.run("drop trigger a3_inject");
    }
    // One transaction: the occurrence and its card are both gone.
    expect(problemsOfClass(r.store.q, "21")).toHaveLength(1);
    expect(improvementCards(r.store.q)).toEqual([]);
    // The retry, in one transaction, gives one of each.
    deliver(r.store, occurrence("21", "x:2"));
    expect(problemsOfClass(r.store.q, "21")).toHaveLength(2);
    expect(improvementCards(r.store.q)).toHaveLength(1);
  } finally {
    r.cleanup();
  }
});

test("7: the queue is the index, not memory: reopen the store and deliver again (#A3)", () => {
  const r = rig();
  try {
    deliver(r.store, occurrence("21", "x:1"));
    deliver(r.store, occurrence("21", "x:2"));
  } finally {
    r.store.close();
  }
  const again = openStore(join(r.dir, "patrol.db"), { nowMs: 2 });
  try {
    expect(improvementCards(again.q)).toHaveLength(1);
    const replay = again.tx(() => recordOccurrence(again.q, occurrence("21", "x:2")));
    expect(replay.card).toBeNull();
    expect(improvementCards(again.q)).toHaveLength(1);
    // And a direct enqueue for the same class cannot create a second queued card.
    const direct = again.tx(() =>
      enqueueImprovement(again.q, {
        problemId: "999",
        failureClass: "21",
        firstProblemId: "1",
        createdAtMs: 5,
      }),
    );
    expect(direct.created).toBe(false);
    expect(improvementCards(again.q)).toHaveLength(1);
  } finally {
    again.close();
    rmSync(r.dir, { recursive: true, force: true });
  }
});

test("9: an invalid enqueue is refused before any query, so the listing stays readable (#A3 R2)", () => {
  const r = rig();
  try {
    // Outside a transaction, exactly as a caller without one would: a class the contract refuses.
    expect(() =>
      enqueueImprovement(r.store.q, {
        problemId: "p1",
        failureClass: "c21",
        firstProblemId: "p0",
        createdAtMs: 1,
      }),
    ).toThrow();
    expect(improvementCards(r.store.q)).toEqual([]);
    expect(r.store.q.get<{ n: number }>("select count(*) as n from improvement_cards")).toEqual({
      n: 0,
    });
    // And the listing still parses for a later, valid card.
    deliver(r.store, occurrence("21", "x:1"));
    deliver(r.store, occurrence("21", "x:2"));
    expect(improvementCards(r.store.q)).toHaveLength(1);
  } finally {
    r.cleanup();
  }
});

test("8: the card is closed: an extra key or another status is refused (#A3)", () => {
  const card = {
    schema_version: 1,
    id: "2",
    failure_class: "21",
    first_problem_id: "1",
    status: "queued",
    created_at_ms: 1,
  };
  expect(improvementCardSchema.safeParse(card).success).toBe(true);
  expect(improvementCardSchema.safeParse({ ...card, extra: 1 }).success).toBe(false);
  expect(improvementCardSchema.safeParse({ ...card, status: "done" }).success).toBe(false);
  expect(improvementCardSchema.safeParse({ ...card, created_at_ms: -1 }).success).toBe(false);
  // The generated schema names itself: the title comes from the exhaustive map, never a fallback.
  const json = JSON.parse(
    readFileSync(
      join(import.meta.dir, "../../packages/kernel/schemas/improvement-card.schema.json"),
      "utf8",
    ),
  ) as { title?: string; required?: string[] };
  expect(json.title).toBe("ImprovementCard");
  expect(json.required?.sort()).toEqual(Object.keys(card).sort());
});
