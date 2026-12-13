import { expect, test } from "bun:test";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { createWorld, disposeWorld, FakeTurnRuntime } from "@patrolworks/testing";

const request = {
  cardId: "c1",
  roundId: "r1",
  stage: "build" as const,
  workspace: "/tmp/workspace",
  task: {} as never,
  env: {},
  deadlineMs: 1000,
};

test("the world is disposable, migrated and uses the turn runtime port, not the engine", async () => {
  const runtime = new FakeTurnRuntime();
  const world = await createWorld({ runtime });
  const dir = world.dir;
  try {
    expect(existsSync(join(dir, "patrol.db"))).toBe(true);
    expect(statSync(join(dir, "patrol.db")).mode & 0o777).toBe(0o600);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(
      world.store.q.get<{ version: number }>(
        "select max(version) as version from schema_migrations",
      ),
    ).toEqual({ version: 2 });
    expect(await runtime.run(request, new AbortController().signal)).toEqual({
      status: "completed",
      reason: "",
      result: {},
      mode: "local-trusted",
    });
    expect(runtime.requests).toHaveLength(1);
  } finally {
    await disposeWorld(world);
  }
  expect(existsSync(dir)).toBe(false);
});
