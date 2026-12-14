import { readFileSync } from "node:fs";
import { LocalWorktree, loopContext, openStore, ReconcileLoop } from "@patrolworks/orchestrator";
import { RealProcessPort, systemClock } from "@patrolworks/platform";
import { FakeCi, FakeForge, StaticHarness } from "@patrolworks/testing";

type Config = {
  store: string;
  repo: string;
  base: string;
  home: string;
  owner: string;
  deadlineMs: number;
  leaseTtlMs: number;
  workRoot: string;
  harness: { argv: string[]; env: Record<string, string> };
};

const config = JSON.parse(readFileSync(process.argv[2] ?? "", "utf8")) as Config;
const store = openStore(config.store, { nowMs: Date.now() });
const harness = new StaticHarness("fake", config.harness.argv, config.harness.env);
const ctx = loopContext({
  store,
  runtime: new LocalWorktree({
    home: config.home,
    repo: config.repo,
    baseSha: config.base,
    harness,
    clock: systemClock,
    process: new RealProcessPort(),
    rootDir: config.workRoot,
    stopBudgetMs: 500,
  }),
  forge: new FakeForge(),
  ci: new FakeCi(),
  clock: systemClock,
  rules: { handoff: "automatic", max_review_attempts: 1 },
  repo: config.repo,
  profile: { name: "f1", sha256: "b".repeat(64) },
  rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
  harness,
  home: config.home,
  owner: config.owner,
  deadlineMs: config.deadlineMs,
  leaseTtlMs: config.leaseTtlMs,
  pollMs: 10,
});
await new ReconcileLoop(ctx).runUntilIdle();
store.close();
