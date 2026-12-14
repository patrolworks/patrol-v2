import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore, problemsOfClass, recordProblem } from "@patrolworks/orchestrator";

const at = "2026-12-14T00:00:00.000Z";

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "patrol-problems-"));
  const store = openStore(join(dir, "patrol.db"), { nowMs: 1 });
  return {
    store,
    cleanup: () => {
      store.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("the first occurrence is recorded, a distinct repeat is not_delivered, and a replay adds nothing (#A2)", () => {
  const r = rig();
  try {
    const first = recordProblem(r.store.q, {
      failure_class: "21",
      card_id: "c1",
      sha: "a".repeat(40),
      source: "spec-review",
      replay_key: "c1:spec-review:1",
      occurred_at: at,
    });
    expect(first.outcome).toBe("new");
    expect(first.cause).toBe("absent");
    expect(first.problem.cause).toBe("absent");

    // The same occurrence, replayed: the row already there, and no second row.
    const replay = recordProblem(r.store.q, {
      failure_class: "21",
      card_id: "c1",
      sha: "a".repeat(40),
      source: "spec-review",
      replay_key: "c1:spec-review:1",
      occurred_at: at,
    });
    expect(replay.outcome).toBe("replay");
    expect(replay.problem.replay_key).toBe(first.problem.replay_key);

    // A distinct repeat of the same class: the defect the flow said it fixed, met again.
    const repeat = recordProblem(r.store.q, {
      failure_class: "21",
      card_id: "c2",
      sha: "b".repeat(40),
      source: "build-review",
      replay_key: "c2:build-review:1",
      occurred_at: at,
    });
    expect(repeat.outcome).toBe("new");
    expect(repeat.problem.cause).toBe("not_delivered");

    expect(problemsOfClass(r.store.q, "21").map((item) => item.cause)).toEqual([
      "absent",
      "not_delivered",
    ]);
  } finally {
    r.cleanup();
  }
});

test("a caller can act in the same transaction, only on a new not_delivered (#A2, A3's requirement)", () => {
  const r = rig();
  try {
    const acted: string[] = [];
    const record = (replayKey: string): void => {
      r.store.tx(() => {
        const recorded = recordProblem(r.store.q, {
          failure_class: "21",
          card_id: "c1",
          sha: null,
          source: "gate",
          replay_key: replayKey,
          occurred_at: at,
        });
        // A3's rule, proven here: enqueue only on a distinct repeat, never on a replay.
        if (recorded.cause === "not_delivered" && recorded.outcome === "new")
          acted.push(recorded.problem.replay_key);
      });
    };
    record("c1:gate:21");
    record("c1:gate:21");
    record("c1:gate:21:2");
    record("c1:gate:21:2");
    expect(acted).toEqual(["c1:gate:21:2"]);
  } finally {
    r.cleanup();
  }
});

test("an invalid occurrence is refused before any query, so its replay key is not poisoned (#A2 R2)", () => {
  const r = rig();
  try {
    // The class must be a number as text: `c21` is outside the contract. Called **outside** a transaction, exactly as a
    // caller without one would: the parse must happen before the insert, or the row stays behind.
    expect(() =>
      recordProblem(r.store.q, {
        failure_class: "c21",
        card_id: "c1",
        sha: null,
        source: "gate",
        replay_key: "k",
        occurred_at: at,
      }),
    ).toThrow();
    // Nothing reached the table, and the key can be used by a valid record afterwards.
    expect(problemsOfClass(r.store.q, "c21")).toEqual([]);
    expect(r.store.q.get<{ n: number }>("select count(*) as n from problems")).toEqual({ n: 0 });
    const valid = r.store.tx(() =>
      recordProblem(r.store.q, {
        failure_class: "21",
        card_id: "c1",
        sha: null,
        source: "gate",
        replay_key: "k",
        occurred_at: at,
      }),
    );
    expect(valid.outcome).toBe("new");
  } finally {
    r.cleanup();
  }
});

test("the first occurrence keeps the cause it was seen with (#A2)", () => {
  const r = rig();
  try {
    const weak = recordProblem(r.store.q, {
      failure_class: "17",
      cause: "weak",
      card_id: "c1",
      sha: null,
      source: "gate",
      replay_key: "c1:gate:17",
      occurred_at: at,
    });
    expect(weak.problem.cause).toBe("weak");
    const repeat = recordProblem(r.store.q, {
      failure_class: "17",
      card_id: "c1",
      sha: null,
      source: "gate",
      replay_key: "c1:gate:17:again",
      occurred_at: at,
    });
    expect(repeat.problem.cause).toBe("not_delivered");
  } finally {
    r.cleanup();
  }
});
