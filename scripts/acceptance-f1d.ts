import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runAcceptance } from "@patrolworks/orchestrator";
import { RealProcessPort, systemClock } from "@patrolworks/platform";

/**
 * F1d final-acceptance harness entrypoint (preparation): runs the deterministic stub turn through the real
 * local-worktree runtime, the local forge and the run-evidence writer, printing one curated line per gate.
 * The real acceptance run (after F1b2 and the Claude adapter) swaps only the harness identity passed here.
 *
 * Usage: bun scripts/acceptance-f1d.ts [--repo DIR] [--out PATH] [--card ID] [--keep]
 * Exit: 0 when every gate passes, 1 when any gate fails, 2 on invalid arguments.
 */

const args = process.argv.slice(2);
let repo = ".";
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
    process.stderr.write("usage: acceptance-f1d [--repo DIR] [--out PATH] [--card ID] [--keep]\n");
    process.exit(2);
  }
}

const repoRoot = resolve(import.meta.dir, "..");
const targetRepo = resolve(repo);
const evidencePath = resolve(out);
const tempRoot = mkdtempSync(join(tmpdir(), "patrol-f1d-acceptance-"));

try {
  const report = await runAcceptance({
    operatorHome: join(tempRoot, "operator-home"),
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
