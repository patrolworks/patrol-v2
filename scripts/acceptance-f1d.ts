import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RealProcessPort, recordOptIn, systemClock, UNIT_PATH } from "@patrolworks/platform";
import { runAcceptance } from "./acceptance/harness.ts";

/**
 * F1d final-acceptance harness entrypoint (preparation): runs the deterministic stub turn through the real
 * local-worktree runtime, the local forge and the run-evidence writer, printing one curated line per gate
 * and, for every failed gate, its redacted reason to stderr. The real acceptance run (after F1b2 and the
 * Claude adapter) swaps only the harness identity passed here; it never writes the trust opt-in.
 *
 * `--repo` is required: the harness publishes `acceptance/<card>` refs into that repository, so a run from
 * the wrong directory must not default to writing there.
 *
 * Usage: bun scripts/acceptance-f1d.ts --repo DIR [--out PATH] [--card ID] [--keep]
 * Exit: 0 when every gate passes, 1 when any gate fails, 2 on invalid arguments.
 */

const args = process.argv.slice(2);
let repo: string | null = null;
let out = "evidence.json";
let cardId = "f1d-acceptance";
let keep = false;
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--repo" && args[i + 1] !== undefined) {
    repo = args[++i] ?? repo;
  } else if (arg === "--out" && args[i + 1] !== undefined) {
    out = args[++i] ?? out;
  } else if (arg === "--card" && args[i + 1] !== undefined) {
    cardId = args[++i] ?? cardId;
  } else if (arg === "--keep") {
    keep = true;
  } else {
    process.stderr.write("usage: acceptance-f1d --repo DIR [--out PATH] [--card ID] [--keep]\n");
    process.exit(2);
  }
}
if (repo === null) {
  process.stderr.write("usage: acceptance-f1d --repo DIR [--out PATH] [--card ID] [--keep]\n");
  process.exit(2);
}

const repoRoot = resolve(import.meta.dir, "..");
const targetRepo = resolve(repo);
const evidencePath = resolve(out);
const tempRoot = mkdtempSync(join(tmpdir(), "patrol-f1d-acceptance-"));
const operatorHome = join(tempRoot, "operator-home");

function rootCommitOf(target: string): string {
  const done = Bun.spawnSync(["git", "-C", target, "rev-list", "--max-parents=0", "HEAD"], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: UNIT_PATH, HOME: operatorHome, GIT_TERMINAL_PROMPT: "0" },
  });
  if (done.exitCode !== 0) throw new Error("cannot read the target repository root commit");
  return done.stdout.toString().trim();
}

try {
  // Preparation only: this script is the operator for the temp home it just created, so it records the
  // opt-in there before the harness reads it. The harness itself never writes the record, and the real
  // acceptance run requires an operator-recorded opt-in and writes none.
  recordOptIn(operatorHome, targetRepo, rootCommitOf(targetRepo));
  const report = await runAcceptance({
    operatorHome,
    targetRepo,
    personaDir: join(repoRoot, "content/personas/developer"),
    forgeDir: join(tempRoot, "forge.git"),
    evidencePath,
    cardId,
    harnessName: "stub",
    harnessVersion: "0",
    clock: systemClock,
    wallNow: () => Date.now(),
    process: new RealProcessPort(),
    workRootDir: join(tempRoot, "worktrees"),
    stubPath: join(repoRoot, "test/support/acceptance-stub.ts"),
  });
  for (const gate of report.gates) {
    process.stdout.write(`gate ${gate.name} ${gate.verdict}\n`);
    if (gate.verdict === "fail") {
      process.stderr.write(`gate ${gate.name} failed: ${gate.reason ?? "no reason recorded"}\n`);
    }
  }
  process.stdout.write(`evidence ${evidencePath}\n`);
  process.stdout.write(`verdict ${report.ok ? "pass" : "fail"}\n`);
  if (!keep) rmSync(tempRoot, { recursive: true, force: true });
  process.exit(report.ok ? 0 : 1);
} catch (error) {
  process.stderr.write("acceptance harness failed before completing its gates\n");
  if (!keep) rmSync(tempRoot, { recursive: true, force: true });
  throw error;
}
