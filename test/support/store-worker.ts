import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openStore } from "@patrolworks/orchestrator";

const [mode, dbPath, barrier, outDir, owner] = process.argv.slice(2) as [
  string,
  string,
  string,
  string,
  string,
];
const store = openStore(dbPath, { nowMs: 0 });
writeFileSync(join(barrier, `ready-${process.pid}`), "");
const deadline = Date.now() + 20_000;
while (!existsSync(join(barrier, "go"))) {
  if (Date.now() > deadline) {
    store.close();
    process.exit(3);
  }
  Bun.sleepSync(1);
}
let result: unknown;
if (mode === "claim") result = store.claimRound("r1", owner, 60_000, 1000);
else if (mode === "count")
  result = store.q.get<{ value: number }>(
    "update counters set value = value + 1 where key = 'c' returning value",
  );
store.close();
writeFileSync(join(outDir, `${owner}.json`), JSON.stringify(result));
