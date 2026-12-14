import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type TaskEnvelope, taskEnvelopeSchema } from "@patrolworks/kernel";
import {
  type Clock,
  type EvidenceGate,
  optInFor,
  type ProcessPort,
  type RunEvidence,
  readTrust,
  UNIT_PATH,
  validateEvidence,
} from "@patrolworks/platform";
import { StaticHarness } from "@patrolworks/testing";
import {
  initLocalForge,
  publishToLocalForge,
  readLocalForgeRef,
} from "../../packages/orchestrator/src/forge.ts";
import { verifyPersonaBundle } from "../../packages/orchestrator/src/persona.ts";
import { LocalWorktree } from "../../packages/orchestrator/src/runtime/local-worktree.ts";
import type { TurnRequest } from "../../packages/orchestrator/src/runtime/port.ts";

/**
 * The F1d final-acceptance preparation harness (scripts, not product API): it proves the mechanics the real
 * acceptance needs — persona digest, an existing trust record read read-only, one completed turn, one forge
 * publish, a group stop with no orphaned process, and a schema-valid `evidence.json` — against a
 * deterministic stub turn spawned through the real `local-worktree` runtime. The real run (after F1b2 and
 * the Claude adapter) swaps only the harness argv; every gate here stays. The gate named `kill-resume` is
 * reserved for that run: this preparation stops a turn orderly and never reattaches by dispatch key.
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
  | { kind: "failure"; reason: string };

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
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { kind: "failure", reason: message.slice(0, 300) };
  }
}

export interface AcceptanceDeps {
  /** Operator home holding the opt-in record. The harness only reads it; it never writes the record. */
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
  /** Stub mode for the group-stop leg (`long` normally; tests inject a malformed-pids mode). */
  longMode?: string;
  deadlineMs?: number;
}

export type AcceptanceGateReport = EvidenceGate & { reason?: string };

export type AcceptanceReport = {
  gates: AcceptanceGateReport[];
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

/** Validates the stub's pids.json shape: two positive integers and a grandchild pid or null, distinct. */
function validatePids(raw: unknown): { pid: number; child: number | null } | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as { pid?: unknown; child?: unknown };
  const valid = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value > 0 && value < 2 ** 31;
  if (!valid(record.pid)) return null;
  if (record.child !== null && !valid(record.child)) return null;
  if (record.child === record.pid) return null;
  return { pid: record.pid, child: record.child };
}

function acceptanceTask(
  cardId: string,
  baseSha: string,
  personaName: string,
  personaDigest: string,
): TaskEnvelope {
  // Kernel sha256 fields carry bare hex; the `sha256:` prefix belongs to evidence/persona digests only.
  // The zeros snapshot digest is a preparation stub; the real run binds the issue snapshot (runbook).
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
 * Runs the prepared acceptance sequence and records one gate per leg. Every leg is isolated so a failure is a
 * recorded `fail` verdict carrying a redacted reason, never an exception escaping the harness. Evidence is
 * written only when the persona, the base and the head are all proven; otherwise the report says so and no
 * file is written. The report's `ok` is true only when every gate passed and the evidence file was written.
 */
export async function runAcceptance(deps: AcceptanceDeps): Promise<AcceptanceReport> {
  const startedAtMs = Math.round(deps.wallNow());
  const gates: AcceptanceGateReport[] = [];
  const gate = (name: string, ok: boolean, reason?: string): boolean => {
    gates.push({
      name,
      verdict: ok ? "pass" : "fail",
      ...(ok || reason === undefined ? {} : { reason }),
    });
    return ok;
  };
  const redact = (text: string): string => {
    let out = text;
    const paths = [
      deps.operatorHome,
      deps.targetRepo,
      deps.personaDir,
      deps.forgeDir,
      deps.workRootDir,
      deps.evidencePath,
      dirname(deps.evidencePath),
    ].sort((a, b) => b.length - a.length);
    for (const path of paths) out = out.split(path).join("<path>");
    return out.slice(0, 300);
  };
  const errorReason = (error: unknown): string =>
    redact(error instanceof Error ? error.message : String(error)) || "unknown error";
  const deadlineMs = deps.deadlineMs ?? 120_000;
  const cardId = deps.cardId;
  const safeCard = sanitizeName(cardId);
  const branch = `acceptance/${safeCard}`;

  let personaName = "unknown";
  let personaDigest = ZERO_DIGEST;
  let personaOk = false;
  let baseSha = "";
  let headSha: string | null = null;
  const killedPids: number[] = [];

  // Gate 1: the persona bundle verifies against its canonical digest.
  try {
    const verified = await verifyPersonaBundle(deps.personaDir);
    if (verified.kind === "ok") {
      personaName = verified.name;
      personaDigest = verified.digest;
      personaOk = true;
      gate("persona-digest", true);
    } else {
      const code = (verified as { code?: unknown }).code;
      gate(
        "persona-digest",
        false,
        `verification ${verified.kind}${typeof code === "string" ? ` (${code})` : ""}`,
      );
    }
  } catch (error) {
    gate("persona-digest", false, errorReason(error));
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

  // Gate 1b: the target repository has no remotes (A21). A turn runs as the operator; a git/ssh remote would
  // read ~/.ssh outside the sandbox HOME, so the pre-check refuses before any worktree or turn.
  let remotes: string[] = [];
  try {
    const text = gitText(deps.targetRepo, ["remote"], deps.operatorHome);
    remotes = text === "" ? [] : text.split("\n").filter((name) => name !== "");
  } catch (error) {
    gate("no-remotes", false, errorReason(error));
    return { gates, evidence: null, headSha: null, ok: false };
  }
  if (
    !gate(
      "no-remotes",
      remotes.length === 0,
      remotes.length === 0 ? undefined : `the target repository has remotes: ${remotes.join(", ")}`,
    )
  )
    return { gates, evidence: null, headSha: null, ok: false };

  mkdirSync(deps.workRootDir, { recursive: true, mode: 0o700 });
  const stubPath = deps.stubPath;

  const runtime = new LocalWorktree({
    home: deps.operatorHome,
    repo: deps.targetRepo,
    baseSha,
    harness: new StaticHarness("acceptance", [process.execPath, stubPath], {
      PATROL_ACCEPTANCE_MODE: "commit",
    }),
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

  // Gate 2: trust-record — an operator opt-in record already exists (read-only; the harness never writes it),
  // and the runtime can create and destroy a probe sandbox against it.
  try {
    const trust = await readTrust(deps.operatorHome);
    const record =
      trust.kind === "ok"
        ? optInFor(trust.records, deps.targetRepo, rootCommit === "" ? undefined : rootCommit)
        : null;
    if (trust.kind === "invalid") {
      gate("trust-record", false, `trust record invalid: ${trust.reason}`);
    } else if (record === null) {
      gate("trust-record", false, "no opt-in record for this repository under the operator home");
    } else {
      const probe = `probe-${safeCard}`;
      await runtime.create({ name: probe, repo: deps.targetRepo, baseSha });
      await runtime.destroy(probe);
      gate("trust-record", true);
    }
  } catch (error) {
    gate("trust-record", false, errorReason(error));
  }

  // Gate 3: one completed stub turn on the real runtime.
  try {
    const result = await runtime.run(request("acceptance-1"), new AbortController().signal);
    const head = (result.result as { head?: unknown } | undefined)?.head;
    if (result.status === "completed" && typeof head === "string" && SHA40.test(head)) {
      headSha = head;
      gate("turn-complete", true);
    } else if (result.status === "completed") {
      gate("turn-complete", false, "completed without a 40-hex head in the turn result file");
    } else {
      gate("turn-complete", false, `not completed (${result.status}): ${redact(result.reason)}`);
    }
  } catch (error) {
    gate("turn-complete", false, errorReason(error));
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
    const okPublish =
      initialized.kind === "ok" &&
      first.kind === "published" &&
      again.kind === "published" &&
      ref.kind === "present" &&
      ref.sha === headSha;
    gate(
      "forge-publish",
      okPublish,
      okPublish
        ? undefined
        : `init=${initialized.kind} first=${first.kind} again=${again.kind} ref=${ref.kind}`,
    );
  } catch (error) {
    gate("forge-publish", false, errorReason(error));
  }

  // Gate 5: group-stop — a long turn (leader plus grandchild) is stopped as one group and its sandbox
  // destroyed; both pids are proven dead. This proves neither a kill nor a dispatch-key resume: those names
  // stay reserved for the real F1b2/F1d leg. The sandbox is destroyed in `finally` on every path.
  const stopName = `group-stop-${safeCard}`;
  try {
    await runtime.create({
      name: stopName,
      repo: deps.targetRepo,
      baseSha,
      env: { PATROL_ACCEPTANCE_MODE: deps.longMode ?? "long" },
    });
    await runtime.startTurn(
      stopName,
      stopName,
      { argv: [process.execPath, stubPath], env: { PATROL_ACCEPTANCE_MODE: "commit" } },
      deadlineMs,
    );
    const pidsPath = join(deps.workRootDir, stopName, ".patrol/pids.json");
    const waitUntil = deps.clock.now() + 15_000;
    let pids: { pid: number; child: number | null } | null = null;
    let announced = false;
    while (deps.clock.now() < waitUntil) {
      if (existsSync(pidsPath)) {
        announced = true;
        pids = validatePids(JSON.parse(readFileSync(pidsPath, "utf8")));
        break;
      }
      await deps.clock.sleep(10);
    }
    if (!announced) throw new Error("the long turn never announced its pids");
    if (pids === null) throw new Error("pids.json shape invalid");
    killedPids.push(pids.pid);
    if (pids.child !== null) killedPids.push(pids.child);
    const stopped = await runtime.stopTurn(stopName, stopName);
    const state = await runtime.turnState(stopName, stopName);
    const groupGone = state.group_alive === false && killedPids.every((pid) => !pidAlive(pid));
    await runtime.destroy(stopName);
    const sandboxGone =
      !existsSync(join(deps.workRootDir, stopName)) &&
      !existsSync(join(deps.workRootDir, `${stopName}.home`));
    const okStop = stopped === true && groupGone && sandboxGone;
    gate(
      "group-stop",
      okStop,
      okStop
        ? undefined
        : `stopped=${stopped} groupAlive=${state.group_alive} sandboxGone=${sandboxGone}`,
    );
  } catch (error) {
    gate("group-stop", false, errorReason(error));
  } finally {
    await runtime.destroy(stopName).catch(() => undefined);
  }

  // Gate 6: no orphans — stopped pids stay dead and no sandbox directory survives under the work root.
  try {
    const leftovers = readdirSync(deps.workRootDir);
    const okOrphans = killedPids.every((pid) => !pidAlive(pid)) && leftovers.length === 0;
    gate(
      "no-orphans",
      okOrphans,
      okOrphans ? undefined : `leftovers under work root: ${leftovers.join(", ")}`,
    );
  } catch (error) {
    gate("no-orphans", false, errorReason(error));
  }

  // Gate 7: the run evidence builds, validates closed, and is written curated (0600). Without a proven
  // persona, base and head no evidence is written at all: the schema has no "absent" for those fields.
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
  const proven =
    personaOk &&
    rootCommit !== "" &&
    SHA40.test(baseSha) &&
    headSha !== null &&
    SHA40.test(headSha);
  if (!proven) {
    gate(
      "evidence-valid",
      false,
      `no evidence written: persona=${personaOk} base=${SHA40.test(baseSha) && rootCommit !== ""} head=${headSha !== null}`,
    );
  } else {
    try {
      const tentative = buildWith("pass");
      if (tentative.kind !== "ok")
        throw new Error(`evidence does not validate: ${tentative.errors.join("; ")}`);
      const written = await writeRunEvidence(deps.evidencePath, tentative.evidence);
      if (written.kind === "invalid")
        throw new Error(`evidence refused: ${written.errors.join("; ")}`);
      if (written.kind === "failure") throw new Error(`evidence write failed: ${written.reason}`);
      evidence = tentative.evidence;
      gate("evidence-valid", true);
    } catch (error) {
      const failed = buildWith("fail");
      if (failed.kind === "ok") {
        evidence = failed.evidence;
        await writeRunEvidence(deps.evidencePath, evidence);
      }
      gate("evidence-valid", false, errorReason(error));
    }
  }

  return { gates, evidence, headSha, ok: gates.every((entry) => entry.verdict === "pass") };
}
