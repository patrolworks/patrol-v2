import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type TaskEnvelope, taskEnvelopeSchema } from "@patrolworks/kernel";
import {
  type Clock,
  type EvidenceGate,
  type ProcessPort,
  type RunEvidence,
  recordOptIn,
  UNIT_PATH,
  validateEvidence,
} from "@patrolworks/platform";
import { initLocalForge, publishToLocalForge, readLocalForgeRef } from "./forge.ts";
import { verifyPersonaBundle } from "./persona.ts";
import { LocalWorktree } from "./runtime/local-worktree.ts";
import type { TurnRequest } from "./runtime/port.ts";

/**
 * The F1d final-acceptance preparation: the harness that the real acceptance run executes after F1b2 lands
 * the real BoardReader and the Claude adapter. It proves the mechanics now — persona digest, trust/opt-in,
 * one completed turn, one forge publish, kill/resume with no orphaned process, and a schema-valid
 * `evidence.json` — against a deterministic stub turn spawned through the real `local-worktree` runtime.
 * The real run swaps only the harness argv (name/version recorded in evidence); every gate here stays.
 */

export type RunEvidenceInput = {
  cardId: string;
  baseSha: string;
  headSha: string;
  gates: readonly EvidenceGate[];
  harnessName: string;
  harnessVersion: string;
  personaName: string;
  personaDigest: string;
  startedAtMs: number;
  finishedAtMs: number;
};

export type BuildRunEvidence =
  | { kind: "ok"; evidence: RunEvidence }
  | { kind: "invalid"; errors: string[] };

const iso = (ms: number): string => new Date(ms).toISOString();

/** Builds one run-kind evidence object and proves it against the closed v1 schema before anything is written. */
export function buildRunEvidence(input: RunEvidenceInput): BuildRunEvidence {
  const evidence: RunEvidence = {
    schema: 1,
    kind: "run",
    mode: "local-trusted",
    runtime: "local-worktree",
    card_id: input.cardId,
    base_sha: input.baseSha,
    head_sha: input.headSha,
    gates: input.gates.map((gate) => ({ name: gate.name, verdict: gate.verdict })),
    harness: { name: input.harnessName, version: input.harnessVersion },
    persona: { name: input.personaName, digest: input.personaDigest },
    started_at: iso(input.startedAtMs),
    finished_at: iso(input.finishedAtMs),
    duration_ms: Math.max(0, input.finishedAtMs - input.startedAtMs),
  };
  const errors = validateEvidence(evidence);
  return errors.length === 0 ? { kind: "ok", evidence } : { kind: "invalid", errors };
}

export type WriteRunEvidence =
  | { kind: "ok" }
  | { kind: "invalid"; errors: string[] }
  | { kind: "failure" };

/** Writes the evidence as curated JSON (0600): validated first, so an invalid object never reaches disk. */
export async function writeRunEvidence(
  path: string,
  evidence: RunEvidence,
): Promise<WriteRunEvidence> {
  const errors = validateEvidence(evidence);
  if (errors.length > 0) return { kind: "invalid", errors };
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 });
    return { kind: "ok" };
  } catch {
    return { kind: "failure" };
  }
}

export interface AcceptanceDeps {
  /** Harness-owned operator home (temp in preparation): holds the trust record the harness writes. */
  operatorHome: string;
  targetRepo: string;
  personaDir: string;
  forgeDir: string;
  evidencePath: string;
  cardId: string;
  harnessName: string;
  harnessVersion: string;
  clock: Clock;
  /** Wall-clock epoch milliseconds for evidence timestamps (the monotonic clock above serves deadlines only). */
  wallNow: () => number;
  process: ProcessPort;
  /** Parent directory for runtime worktrees; the harness creates it. */
  workRootDir: string;
  /** The stub turn script the preparation runs as its harness (test/support/acceptance-stub.ts). */
  stubPath: string;
  /** Record the opt-in before the trust gate (the preparation always records into its temp home). */
  recordTrust?: boolean;
  deadlineMs?: number;
}

export type AcceptanceReport = {
  gates: EvidenceGate[];
  evidence: RunEvidence | null;
  headSha: string | null;
  ok: boolean;
};

const SHA40 = /^[0-9a-f]{40}$/;
const ZERO_DIGEST = `sha256:${"0".repeat(64)}`;

function gitText(repo: string, args: readonly string[], home: string): string {
  const done = Bun.spawnSync(["git", "-C", repo, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: UNIT_PATH, HOME: home, GIT_TERMINAL_PROMPT: "0" },
  });
  if (done.exitCode !== 0) throw new Error("git failed");
  return done.stdout.toString().trim();
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

function acceptanceTask(
  cardId: string,
  baseSha: string,
  personaName: string,
  personaDigest: string,
): TaskEnvelope {
  // Kernel sha256 fields carry bare hex; the `sha256:` prefix belongs to evidence/persona digests only.
  const bareHex = (digest: string): string =>
    digest.startsWith("sha256:") ? digest.slice(7) : digest;
  return taskEnvelopeSchema.parse({
    schema_version: 1,
    execution_id: `acceptance-${cardId}`,
    card_id: cardId,
    generation: 1,
    stage: "build",
    attempt: 1,
    candidate: "A",
    issue: { number: 1, snapshot_sha256: "0".repeat(64) },
    repository: { base_sha: baseSha, expected_head_sha: baseSha },
    profile: { name: personaName, sha256: bareHex(personaDigest) },
    inputs: [{ kind: "persona", id: personaName, sha256: bareHex(personaDigest) }],
    feedback: [],
    limits: { deadline_seconds: 300 },
  });
}

const sanitizeName = (value: string): string => value.replace(/[^a-zA-Z0-9_-]/g, "-") || "card";

/**
 * Runs the prepared acceptance sequence and records one gate per leg. Every leg is isolated in try/catch so a
 * failure is a recorded `fail` verdict, never an exception escaping the harness or a half-written evidence.
 * The report's `ok` is true only when every gate passed and the evidence file was written and valid.
 */
export async function runAcceptance(deps: AcceptanceDeps): Promise<AcceptanceReport> {
  const startedAtMs = Math.round(deps.wallNow());
  const gates: EvidenceGate[] = [];
  const gate = (name: string, ok: boolean): boolean => {
    gates.push({ name, verdict: ok ? "pass" : "fail" });
    return ok;
  };
  const deadlineMs = deps.deadlineMs ?? 120_000;
  const cardId = deps.cardId;
  const safeCard = sanitizeName(cardId);
  const branch = `acceptance/${safeCard}`;

  let personaName = "unknown";
  let personaDigest = ZERO_DIGEST;
  let baseSha = "";
  let headSha: string | null = null;
  const killedPids: number[] = [];

  // Gate 1: the persona bundle verifies against its canonical digest.
  try {
    const verified = await verifyPersonaBundle(deps.personaDir);
    if (verified.kind === "ok") {
      personaName = verified.name;
      personaDigest = verified.digest;
      gate("persona-digest", true);
    } else {
      gate("persona-digest", false);
    }
  } catch {
    gate("persona-digest", false);
  }

  // Resolve the target facts the runtime and evidence need.
  try {
    baseSha = gitText(deps.targetRepo, ["rev-parse", "HEAD"], deps.operatorHome);
  } catch {
    baseSha = "";
  }
  const rootCommit = ((): string => {
    try {
      return gitText(deps.targetRepo, ["rev-list", "--max-parents=0", "HEAD"], deps.operatorHome);
    } catch {
      return "";
    }
  })();

  mkdirSync(deps.workRootDir, { recursive: true, mode: 0o700 });
  const stubPath = deps.stubPath;

  const runtime = new LocalWorktree({
    home: deps.operatorHome,
    repo: deps.targetRepo,
    baseSha,
    harness: { argv: [process.execPath, stubPath], env: { PATROL_ACCEPTANCE_MODE: "commit" } },
    clock: deps.clock,
    process: deps.process,
    rootDir: deps.workRootDir,
    stopBudgetMs: 2_000,
  });
  const request = (roundId: string): TurnRequest => ({
    cardId,
    roundId,
    stage: "build",
    workspace: deps.targetRepo,
    task: acceptanceTask(cardId, baseSha, personaName, personaDigest),
    env: {},
    deadlineMs,
  });

  // Gate 2: trust — the opt-in record lets the runtime create a sandbox, which is then destroyed.
  try {
    if (deps.recordTrust !== false) recordOptIn(deps.operatorHome, deps.targetRepo, rootCommit);
    const probe = `probe-${safeCard}`;
    await runtime.create({ name: probe, repo: deps.targetRepo, baseSha });
    await runtime.destroy(probe);
    gate("trust-opt-in", true);
  } catch {
    gate("trust-opt-in", false);
  }

  // Gate 3: one completed stub turn on the real runtime.
  try {
    const result = await runtime.run(request("acceptance-1"), new AbortController().signal);
    const head = (result.result as { head?: unknown } | undefined)?.head;
    if (result.status === "completed" && typeof head === "string" && SHA40.test(head)) {
      headSha = head;
      gate("turn-complete", true);
    } else {
      gate("turn-complete", false);
    }
  } catch {
    gate("turn-complete", false);
  }

  // Gate 4: the completed head publishes to the local forge exactly once (create, then idempotent).
  try {
    if (headSha === null) throw new Error("no head to publish");
    const initialized = await initLocalForge(deps.forgeDir);
    const first = await publishToLocalForge({
      forgeDir: deps.forgeDir,
      workDir: deps.targetRepo,
      sha: headSha,
      branch,
      expectedSha: null,
    });
    const again = await publishToLocalForge({
      forgeDir: deps.forgeDir,
      workDir: deps.targetRepo,
      sha: headSha,
      branch,
      expectedSha: headSha,
    });
    const ref = await readLocalForgeRef(deps.forgeDir, branch);
    gate(
      "forge-publish",
      initialized.kind === "ok" &&
        first.kind === "published" &&
        again.kind === "published" &&
        ref.kind === "present" &&
        ref.sha === headSha,
    );
  } catch {
    gate("forge-publish", false);
  }

  // Gate 5: kill/resume — a long turn (with a grandchild) is stopped as one group, its sandbox destroyed,
  // and a fresh run under the same dispatch identity completes and advances the forge ref exactly once.
  try {
    const killName = `kill-${safeCard}`;
    await runtime.create({
      name: killName,
      repo: deps.targetRepo,
      baseSha,
      env: { PATROL_ACCEPTANCE_MODE: "long" },
    });
    await runtime.startTurn(killName, killName, [process.execPath, stubPath], deadlineMs);
    const pidsPath = join(deps.workRootDir, killName, ".patrol/pids.json");
    const waitUntil = deps.clock.now() + 15_000;
    let pids: { pid: number; child: number | null } | null = null;
    while (deps.clock.now() < waitUntil) {
      if (existsSync(pidsPath)) {
        pids = JSON.parse(readFileSync(pidsPath, "utf8")) as { pid: number; child: number | null };
        break;
      }
      await deps.clock.sleep(10);
    }
    if (pids === null) throw new Error("the long turn never announced its pids");
    killedPids.push(pids.pid);
    if (pids.child !== null) killedPids.push(pids.child);
    const stopped = await runtime.stopTurn(killName, killName);
    const state = await runtime.turnState(killName, killName);
    const groupGone = state.group_alive === false && killedPids.every((pid) => !pidAlive(pid));
    await runtime.destroy(killName);
    const sandboxGone =
      !existsSync(join(deps.workRootDir, killName)) &&
      !existsSync(join(deps.workRootDir, `${killName}.home`));
    const refBeforeResume = await readLocalForgeRef(deps.forgeDir, branch);
    const resumed = await runtime.run(request("acceptance-1"), new AbortController().signal);
    const resumedHead = (resumed.result as { head?: unknown } | undefined)?.head;
    let resumedOk = false;
    if (
      resumed.status === "completed" &&
      typeof resumedHead === "string" &&
      SHA40.test(resumedHead) &&
      headSha !== null
    ) {
      const advanced = await publishToLocalForge({
        forgeDir: deps.forgeDir,
        workDir: deps.targetRepo,
        sha: resumedHead,
        branch,
        expectedSha: headSha,
      });
      const refAfter = await readLocalForgeRef(deps.forgeDir, branch);
      resumedOk =
        advanced.kind === "published" &&
        refAfter.kind === "present" &&
        refAfter.sha === resumedHead;
      if (resumedOk) headSha = resumedHead;
    }
    gate(
      "kill-resume",
      stopped === true &&
        groupGone &&
        sandboxGone &&
        refBeforeResume.kind === "present" &&
        resumedOk,
    );
  } catch {
    gate("kill-resume", false);
  }

  // Gate 6: no orphans — killed pids stay dead and no sandbox directory survives under the work root.
  try {
    const leftovers = readdirSync(deps.workRootDir);
    gate("no-orphans", killedPids.every((pid) => !pidAlive(pid)) && leftovers.length === 0);
  } catch {
    gate("no-orphans", false);
  }

  // Gate 7: the run evidence builds, validates closed, and is written curated (0600).
  let evidence: RunEvidence | null = null;
  const buildWith = (verdict: "pass" | "fail"): ReturnType<typeof buildRunEvidence> =>
    buildRunEvidence({
      cardId,
      baseSha,
      headSha: headSha ?? "",
      gates: [...gates, { name: "evidence-valid", verdict }],
      harnessName: deps.harnessName,
      harnessVersion: deps.harnessVersion,
      personaName,
      personaDigest,
      startedAtMs,
      finishedAtMs: Math.round(deps.wallNow()),
    });
  try {
    if (headSha === null || !SHA40.test(baseSha))
      throw new Error("no valid base/head pair for evidence");
    const tentative = buildWith("pass");
    if (tentative.kind !== "ok") throw new Error("evidence does not validate");
    const written = await writeRunEvidence(deps.evidencePath, tentative.evidence);
    if (written.kind !== "ok") throw new Error("evidence was not written");
    evidence = tentative.evidence;
    gate("evidence-valid", true);
  } catch {
    const failed = buildWith("fail");
    evidence = failed.kind === "ok" ? failed.evidence : null;
    if (evidence !== null) await writeRunEvidence(deps.evidencePath, evidence);
    gate("evidence-valid", false);
  }

  return { gates, evidence, headSha, ok: gates.every((entry) => entry.verdict === "pass") };
}
