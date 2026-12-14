import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  ConsoleSink,
  checkoutOf,
  createLogger,
  FileSecretSource,
  RealProcessPort,
  recordOptIn,
  redact,
  systemClock,
  writeWithheld,
} from "@patrolworks/platform";
import { runAcceptance } from "./acceptance/harness.ts";

/**
 * F1d final-acceptance harness entrypoint (preparation; see docs/acceptance-f1d.md for the runbook): runs
 * the deterministic stub turn through the real local-worktree runtime, the local forge and the run-evidence
 * writer. Gate lines and failure reasons go through the redacting logger (audit #53); the harness itself
 * never writes the trust opt-in (the preparation script records it into its own temp home only). The real
 * acceptance run swaps only the harness identity passed to `runAcceptance`.
 *
 * Usage: bun scripts/acceptance-f1d.ts --repo DIR [--out PATH] [--card ID] [--keep]
 * Exit: 0 when every gate passes, 1 when any gate fails (or output is withheld), 2 on invalid arguments.
 */

const sink = new ConsoleSink();
const args = process.argv.slice(2);
let repo: string | null = null;
let out = "evidence.json";
let cardId = "f1d-acceptance";
let keep = false;
const usage = (): never => {
  sink.write("stderr", "usage: acceptance-f1d --repo DIR [--out PATH] [--card ID] [--keep]\n");
  process.exit(2);
};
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
    usage();
  }
}
const requiredRepo: string = repo ?? usage();

const repoRoot = resolve(import.meta.dir, "..");
const evidencePath = resolve(out);
let tempRoot: string | null = null;
let knownSecrets: readonly string[] = [];
let secretsReadable = true;

try {
  tempRoot = mkdtempSync(join(tmpdir(), "patrol-f1d-acceptance-"));
  const operatorHome = join(tempRoot, "operator-home");
  // Resolve the checkout through the platform's hermetic lookup (audit #50): a subdirectory resolves to
  // its top level, and a non-repo or multi-root target is refused before anything is written anywhere.
  const checkout = checkoutOf(resolve(requiredRepo), operatorHome);
  if (checkout === null) {
    sink.write("stderr", "refused: target is not a single-root checkout\n");
    if (!keep) rmSync(tempRoot, { recursive: true, force: true });
    process.exit(1);
  }
  // Preparation only: this script is the operator for the temp home it just created, so it records the
  // opt-in there before the harness reads it. The harness itself never writes the record, and the real
  // acceptance run requires an operator-recorded opt-in and writes none.
  recordOptIn(operatorHome, checkout.topLevel, checkout.root);
  // One read of the secret source, shared by the logger and the catch below (codex #53): a second read
  // could fold differently, and a failed read must close the output — fixed line only, never a cause
  // redacted with an empty guess at the secret list.
  const secretRead = await new FileSecretSource(operatorHome).read();
  secretsReadable = secretRead.kind !== "failure";
  knownSecrets = secretRead.kind === "values" ? secretRead.values : [];
  const logger = await createLogger({
    home: operatorHome,
    source: { read: async () => secretRead },
    sink,
    withheld: () => writeWithheld(sink),
  });
  const report = await runAcceptance({
    operatorHome,
    targetRepo: checkout.topLevel,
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
    logger,
    secrets: knownSecrets,
  });
  logger.write("stdout", `evidence ${evidencePath}\n`);
  logger.write("stdout", `verdict ${report.ok ? "pass" : "fail"}\n`);
  if (!keep) rmSync(tempRoot, { recursive: true, force: true });
  process.exit(report.ok && logger.state === "open" ? 0 : 1);
} catch (error) {
  // The fixed line stays fixed; the cause rides next to it, redacted whole before any cut (audit #53 R3).
  sink.write("stderr", "acceptance harness failed before completing its gates\n");
  if (secretsReadable) {
    const message = error instanceof Error ? error.message : String(error);
    const firstLine = message.split("\n")[0] ?? "";
    sink.write("stderr", `cause: ${redact(firstLine, knownSecrets)}\n`);
  }
  if (!keep && tempRoot !== null) rmSync(tempRoot, { recursive: true, force: true });
  process.exit(1);
}
