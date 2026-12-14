import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { insertCard, openStore, StoreBoard } from "@patrolworks/orchestrator";
import { defaultStorePath } from "@patrolworks/platform";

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

test("the two compositions call the same function, and name no store file of their own (C3)", () => {
  // The defect was two constants in one file: the run's `state.db` and the daemon's `patrol.db`. One function, two
  // call sites, and no other store file name in the composition root.
  const main = readFileSync(join(REPO, "apps/patrol/src/main.ts"), "utf8");
  const calls = main.match(/defaultStorePath\(/g) ?? [];
  expect(calls).toHaveLength(2);
  expect(main).not.toContain("state.db");
  expect(main).not.toContain('"patrol.db"');
});
