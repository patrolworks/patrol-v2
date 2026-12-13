import { readFileSync, writeFileSync } from "node:fs";

const mode = process.env.PATROL_FAKE_MODE ?? "happy";
if (process.env.PATROL_PID_FILE) writeFileSync(process.env.PATROL_PID_FILE, String(process.pid));

import { writeFileSync as write } from "node:fs";

write(".patrol/turn.log", `fake-harness: ${mode}\n`);
if (mode === "ignore-term") process.on("SIGTERM", () => {});
if (mode === "slow" || mode === "ignore-term") {
  for (;;) await Bun.sleep(1000);
}
if (mode === "no-result") process.exit(0);
if (mode === "bad-result") {
  writeFileSync(".patrol/result.json", "{not json");
  process.exit(0);
}
const task = JSON.parse(readFileSync(".patrol/task.json", "utf8")) as { cardId?: string } | null;
writeFileSync(
  ".patrol/result.json",
  `${JSON.stringify({ status: "done", card: task?.cardId ?? null, home: process.env.HOME ?? null })}\n`,
);
writeFileSync("out.txt", "built\n");
