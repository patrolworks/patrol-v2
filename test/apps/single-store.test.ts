import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insertCard, openStore, StoreBoard } from "@patrolworks/orchestrator";
import { defaultStorePath, resolveStorePath } from "@patrolworks/platform";

const REPO = join(import.meta.dir, "..", "..");

test("run and serve name one default store, so the board sees what the run wrote (C3)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-single-store-"));
  try {
    // The run's writer: a card at the default path.
    const path = defaultStorePath(home);
    const writer = openStore(path, { nowMs: 1 });
    writer.tx(() =>
      insertCard(writer.q, {
        id: "c1",
        repo: "/repo",
        title: "written by the run",
        brief: "brief",
        base_sha: "a".repeat(40),
        state: "awaiting_ci",
        stage: "build",
        created_at_ms: 1,
      }),
    );
    writer.close();

    // The daemon's reader: the same default path, read-only, as `patrol serve` opens it.
    const reader = openStore(path, { readonly: true });
    try {
      const cards = await new StoreBoard(reader.q).board();
      expect(cards.map((card) => card.id)).toEqual(["c1"]);
    } finally {
      reader.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("one resolver decides the store for both commands, and respects PATROL_DB on both (C3)", () => {
  // A home path built from parts, so this file holds no machine path itself.
  const home = ["", "home", "operator"].join("/");
  // Unset: the installation's default, for the run and the daemon alike.
  expect(resolveStorePath(home, {})).toBe(defaultStorePath(home));
  expect(resolveStorePath(home, { PATROL_DB: "  " })).toBe(defaultStorePath(home));
  // Set: the override, and the same override on both sides — the second half of the line.
  expect(resolveStorePath(home, { PATROL_DB: "/data/other.db" })).toBe("/data/other.db");
});

test("the composition root calls the resolver twice and names no store file of its own (C3)", () => {
  // The defect was two constants in one file: the run's `state.db` and the daemon's `patrol.db`. One resolver, two call
  // sites, and no store file name in the composition root — so reverting either call site fails here.
  const main = readFileSync(join(REPO, "apps/patrol/src/main.ts"), "utf8");
  const calls = main.match(/resolveStorePath\(/g) ?? [];
  expect(calls).toHaveLength(2);
  expect(main).not.toContain("state.db");
  expect(main).not.toContain('"patrol.db"');
});

test("with PATROL_DB set, the run and the board still meet in one store (C3)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-single-store-env-"));
  try {
    const override = join(home, "custom", "patrol.db");
    const env = { PATROL_DB: override };
    const path = resolveStorePath(home, env);
    const writer = openStore(path, { nowMs: 1 });
    writer.tx(() =>
      insertCard(writer.q, {
        id: "c2",
        repo: "/repo",
        title: "written at the override",
        brief: "brief",
        base_sha: "a".repeat(40),
        state: "awaiting_ci",
        stage: "build",
        created_at_ms: 1,
      }),
    );
    writer.close();
    const reader = openStore(resolveStorePath(home, env), { readonly: true });
    try {
      const cards = await new StoreBoard(reader.q).board();
      expect(cards.map((card) => card.id)).toEqual(["c2"]);
    } finally {
      reader.close();
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
