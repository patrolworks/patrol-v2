import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";

/**
 * The deterministic stub turn for acceptance preparation (test/support, like fake-harness.ts): mode `commit`
 * (default) writes a file, commits it in the worktree and reports the new head in `.patrol/result.json`;
 * mode `long` spawns a grandchild, records both pids in `.patrol/pids.json`, then runs until killed;
 * mode `long-bad` announces a malformed pids.json shape (the harness must refuse it, and the sandbox
 * teardown must not leak the process).
 */
const mode = process.env.PATROL_ACCEPTANCE_MODE ?? "commit";

function git(args: string[]): string {
  const done = Bun.spawnSync(["git", ...args], {
    cwd: process.cwd(),
    env: process.env,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (done.exitCode !== 0) throw new Error("stub git failed");
  return done.stdout.toString().trim();
}

if (mode === "long-bad") {
  writeFileSync(".patrol/pids.json", JSON.stringify({ pid: "x", child: -1 }));
  for (;;) await Bun.sleep(1000);
}

if (mode === "long") {
  const child = spawn("sleep", ["3600"], { stdio: "ignore" });
  writeFileSync(
    ".patrol/pids.json",
    JSON.stringify({ pid: process.pid, child: child.pid ?? null }),
  );
  for (;;) await Bun.sleep(1000);
}

writeFileSync("out.txt", "acceptance turn output\n");
git(["add", "out.txt"]);
git([
  "-c",
  "user.email=acceptance@example.invalid",
  "-c",
  "user.name=Patrol Acceptance",
  "commit",
  "-m",
  "acceptance turn",
]);
const head = git(["rev-parse", "HEAD"]);
writeFileSync(".patrol/result.json", `${JSON.stringify({ status: "done", head })}\n`);
writeFileSync(".patrol/pids.json", JSON.stringify({ pid: process.pid, child: null }));
