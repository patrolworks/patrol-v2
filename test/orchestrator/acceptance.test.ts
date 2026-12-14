import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { readLocalForgeRef } from "@patrolworks/orchestrator";
import {
  createLogger,
  type Logger,
  RealProcessPort,
  recordOptIn,
  systemClock,
  validateEvidence,
} from "@patrolworks/platform";
import {
  buildRunEvidence,
  runAcceptance,
  writeRunEvidence,
} from "../../scripts/acceptance/harness.ts";

const PERSONA = resolve(import.meta.dir, "../../content/personas/developer");
const SHA = /^[0-9a-f]{40}$/;

function rig(options?: {
  trust?: boolean;
  trustRoot?: string;
  personaDir?: string;
  longMode?: string;
  wallNow?: () => number;
  secrets?: readonly string[];
  logger?: Logger;
  workRootDir?: string;
}) {
  const root = mkdtempSync(join(tmpdir(), "patrol-acceptance-"));
  const repo = join(root, "repo");
  mkdirSync(repo, { recursive: true });
  const git = (args: readonly string[]): string =>
    execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "test@example.invalid"]);
  git(["config", "user.name", "Patrol Test"]);
  writeFileSync(join(repo, "base.txt"), "base\n");
  git(["add", "base.txt"]);
  git(["commit", "-q", "-m", "base"]);
  const base = git(["rev-parse", "HEAD"]);
  const rootCommit = git(["rev-list", "--max-parents=0", "HEAD"]);
  const operatorHome = join(root, "operator-home");
  // The test is the operator for its temp home: it records the opt-in outside the harness, which only reads.
  if (options?.trust !== false) recordOptIn(operatorHome, repo, options?.trustRoot ?? rootCommit);
  const deps = {
    operatorHome,
    targetRepo: repo,
    personaDir: options?.personaDir ?? PERSONA,
    forgeDir: join(root, "forge.git"),
    evidencePath: join(root, "out/evidence.json"),
    cardId: "f1d-acceptance",
    harnessName: "stub",
    harnessVersion: "0",
    clock: systemClock,
    wallNow: options?.wallNow ?? (() => Date.now()),
    process: new RealProcessPort(),
    workRootDir: options?.workRootDir ?? join(root, "worktrees"),
    ...(options?.secrets === undefined ? {} : { secrets: options.secrets }),
    ...(options?.logger === undefined ? {} : { logger: options.logger }),
    stubPath: resolve(import.meta.dir, "../support/acceptance-stub.ts"),
    ...(options?.longMode === undefined ? {} : { longMode: options.longMode }),
  };
  return { root, repo, base, deps, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("the prepared acceptance runs end to end: persona, trust record, turn, forge, group stop, evidence", async () => {
  const r = rig();
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(true);
    expect(report.gates.map((gate) => `${gate.name}:${gate.verdict}`)).toEqual([
      "persona-digest:pass",
      "no-remotes:pass",
      "trust-record:pass",
      "turn-complete:pass",
      "forge-publish:pass",
      "group-stop:pass",
      "no-orphans:pass",
      "evidence-valid:pass",
    ]);
    for (const gate of report.gates) expect(gate.reason).toBeUndefined();
    const head = report.headSha;
    expect(head).not.toBeNull();
    if (head === null) return;
    expect(head).not.toBe(r.base);
    expect(head).toMatch(SHA);

    const evidence = report.evidence;
    expect(evidence).not.toBeNull();
    if (evidence === null) return;
    expect(validateEvidence(evidence)).toEqual([]);
    expect(evidence.mode).toBe("local-trusted");
    expect(evidence.runtime).toBe("local-worktree");
    expect(evidence.base_sha).toBe(r.base);
    expect(evidence.head_sha).toBe(head);
    expect(evidence.persona.name).toBe("developer");
    expect(evidence.duration_ms).toBeGreaterThanOrEqual(0);
    expect(evidence.gates.map((gate) => gate.name)).not.toContain("kill-resume");

    const text = readFileSync(r.deps.evidencePath, "utf8");
    expect(text).not.toContain(r.root);
    expect(text).not.toContain(r.deps.operatorHome);
    expect(statSync(r.deps.evidencePath).mode & 0o777).toBe(0o600);

    const ref = await readLocalForgeRef(r.deps.forgeDir, "acceptance/f1d-acceptance");
    expect(ref).toEqual({ kind: "present", sha: head });
    expect(readdirSync(r.deps.workRootDir)).toEqual([]);
  } finally {
    r.cleanup();
  }
}, 180_000);

test("a target repository with a remote fails the no-remotes pre-check before any turn (A21)", async () => {
  const r = rig();
  try {
    execFileSync("git", ["-C", r.repo, "remote", "add", "origin", "git@example.invalid:x.git"]);
    const report = await runAcceptance(r.deps);
    expect(report.gates.find((gate) => gate.name === "no-remotes")?.verdict).toBe("fail");
    expect(report.evidence).toBeNull();
    expect(report.ok).toBe(false);
  } finally {
    r.cleanup();
  }
}, 60_000);

test("without the trust record the gates fail typed with reasons and no evidence is written", async () => {
  const r = rig({ trust: false });
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(false);
    const byName = new Map(report.gates.map((gate) => [gate.name, gate]));
    expect(byName.get("persona-digest")?.verdict).toBe("pass");
    expect(byName.get("trust-record")?.verdict).toBe("fail");
    expect(byName.get("trust-record")?.reason).toContain("no opt-in record");
    expect(byName.get("turn-complete")?.verdict).toBe("fail");
    expect(byName.get("turn-complete")?.reason).toBeTruthy();
    expect(byName.get("evidence-valid")?.verdict).toBe("fail");
    expect(byName.get("evidence-valid")?.reason).toContain("no evidence written");
    expect(report.evidence).toBeNull();
    expect(report.headSha).toBeNull();
    expect(existsSync(r.deps.evidencePath)).toBe(false);
    expect(readdirSync(r.deps.workRootDir)).toEqual([]);
  } finally {
    r.cleanup();
  }
}, 180_000);

test("a persona that does not verify writes no evidence (no invented digest on disk)", async () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-acceptance-persona-"));
  const badPersona = join(root, "persona-bad");
  cpSync(PERSONA, badPersona, { recursive: true });
  const r = rig({ personaDir: badPersona });
  try {
    // Tamper after the rig copy so the recorded bundle no longer matches its digest.
    const agents = join(badPersona, "agents/developer.md");
    writeFileSync(agents, `${readFileSync(agents, "utf8")}tampered\n`);
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(false);
    const byName = new Map(report.gates.map((gate) => [gate.name, gate]));
    expect(byName.get("persona-digest")?.verdict).toBe("fail");
    expect(byName.get("persona-digest")?.reason).toBeTruthy();
    expect(byName.get("evidence-valid")?.reason).toContain("no evidence written");
    expect(report.evidence).toBeNull();
    expect(existsSync(r.deps.evidencePath)).toBe(false);
    expect(readdirSync(r.deps.workRootDir)).toEqual([]);
  } finally {
    r.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);

test("a malformed pids.json fails group-stop with a reason and leaks no process or worktree", async () => {
  const r = rig({ longMode: "long-bad" });
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(false);
    const byName = new Map(report.gates.map((gate) => [gate.name, gate]));
    expect(byName.get("group-stop")?.verdict).toBe("fail");
    expect(byName.get("group-stop")?.reason).toContain("pids.json shape invalid");
    expect(byName.get("no-orphans")?.verdict).toBe("pass");
    expect(readdirSync(r.deps.workRootDir)).toEqual([]);
    // The proven persona/base/head still let the (failed) run record its evidence.
    expect(report.evidence).not.toBeNull();
    expect(
      report.evidence?.gates.some((gate) => gate.name === "group-stop" && gate.verdict === "fail"),
    ).toBe(true);
  } finally {
    r.cleanup();
  }
}, 180_000);

test("buildRunEvidence validates closed; writeRunEvidence refuses an invalid object", async () => {
  const base = {
    cardId: "c1",
    baseSha: "a".repeat(40),
    headSha: "b".repeat(40),
    gates: [{ name: "only", verdict: "pass" as const }],
    harnessName: "claude",
    harnessVersion: "2.1.339",
    personaName: "developer",
    personaDigest: `sha256:${"c".repeat(64)}`,
    startedAtMs: 1_000,
    finishedAtMs: 2_500,
  };
  const built = buildRunEvidence(base);
  expect(built.kind).toBe("ok");
  if (built.kind === "ok") {
    expect(built.evidence.duration_ms).toBe(1500);
    expect(validateEvidence(built.evidence)).toEqual([]);
  }

  const invalid = buildRunEvidence({ ...base, headSha: "not-a-sha" });
  expect(invalid.kind).toBe("invalid");

  const root = mkdtempSync(join(tmpdir(), "patrol-acceptance-evidence-"));
  try {
    const path = join(root, "evidence.json");
    const written = await writeRunEvidence(path, {
      ...(built.kind === "ok" ? built.evidence : ({} as never)),
      head_sha: "nope",
    });
    expect(written.kind).toBe("invalid");
    expect(existsSync(path)).toBe(false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a trust record for the right path at the wrong root does not satisfy the gate (audit #52)", async () => {
  const r = rig({ trustRoot: "b".repeat(40) });
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(false);
    const trust = report.gates.find((gate) => gate.name === "trust-record");
    expect(trust?.verdict).toBe("fail");
    expect(trust?.reason).toContain("no opt-in record");
  } finally {
    r.cleanup();
  }
}, 180_000);

test("an unreadable root commit refuses trust as unknown, never path-only (audit #52)", async () => {
  const r = rig();
  try {
    const plain = join(r.root, "plain");
    mkdirSync(plain, { recursive: true });
    recordOptIn(r.deps.operatorHome, plain, "b".repeat(40));
    const report = await runAcceptance({ ...r.deps, targetRepo: plain });
    expect(report.ok).toBe(false);
    const trust = report.gates.find((gate) => gate.name === "trust-record");
    expect(trust?.verdict).toBe("fail");
    expect(trust?.reason).toContain("root commit unreadable");
    expect(report.gates.length).toBe(8);
    // The git cause (exit code + first stderr line, redacted) reaches the report, not a bare "git failed".
    const evidenceGate = report.gates.find((gate) => gate.name === "evidence-valid");
    expect(evidenceGate?.reason).toContain("exited 128");
  } finally {
    r.cleanup();
  }
}, 180_000);

test("an unwritable work root records gate verdicts instead of throwing (audit #51)", async () => {
  const r = rig();
  try {
    const blocker = join(r.root, "blocker");
    writeFileSync(blocker, "not a directory\n");
    const report = await runAcceptance({ ...r.deps, workRootDir: join(blocker, "work") });
    expect(report.ok).toBe(false);
    expect(report.gates.length).toBe(8);
    for (const gate of report.gates) {
      if (gate.verdict === "fail") expect(gate.reason).toBeTruthy();
    }
    expect(report.evidence).toBeNull();
    expect(existsSync(r.deps.evidencePath)).toBe(false);
  } finally {
    r.cleanup();
  }
}, 180_000);

test("a poisoned git environment cannot steer the harness git calls (audit #50)", async () => {
  const r = rig();
  const saved = { global: process.env.GIT_CONFIG_GLOBAL, dir: process.env.GIT_DIR };
  try {
    const broken = join(r.root, "broken-gitconfig");
    writeFileSync(broken, "[core\n\tbare = false\n");
    // Also poison the operator HOME's own .gitconfig: dropping GIT_CONFIG_GLOBAL=/dev/null (the old
    // inline env) makes git read it and fail — the hermetic env is what keeps the run green.
    writeFileSync(join(r.deps.operatorHome, ".gitconfig"), "[core\n\tbare = false\n");
    process.env.GIT_CONFIG_GLOBAL = broken;
    process.env.GIT_DIR = join(r.root, "decoy.git");
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(true);
  } finally {
    if (saved.global === undefined) delete process.env.GIT_CONFIG_GLOBAL;
    else process.env.GIT_CONFIG_GLOBAL = saved.global;
    if (saved.dir === undefined) delete process.env.GIT_DIR;
    else process.env.GIT_DIR = saved.dir;
    r.cleanup();
  }
}, 180_000);

test("a synthetic secret in a failure cause is redacted from the report, the evidence and the sink (audit #53)", async () => {
  const SECRET = "synthetic-secret-value-1234567890";
  // The sleep leg is the secret carrier (audit #53): any wait in the runtime or the group-stop poll
  // throws it, and the recorded reason must come back redacted.
  const clock = {
    now: () => performance.now(),
    sleep: async (): Promise<never> => {
      throw new Error(`sleep failed with ${SECRET}`);
    },
  };
  const lines: string[] = [];
  const sink = {
    write: (_stream: "stdout" | "stderr", text: string): void => {
      lines.push(text);
    },
  };
  const r0 = rig();
  const logger = await createLogger({
    home: r0.deps.operatorHome,
    source: { read: async () => ({ kind: "values" as const, values: [SECRET] }) },
    sink,
    withheld: () => undefined,
  });
  r0.cleanup();
  const r = rig({ secrets: [SECRET], logger });
  Object.assign(r.deps, { clock });
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(false);
    for (const gate of report.gates) expect(gate.reason ?? "").not.toContain(SECRET);
    const evidenceGate = report.gates.find((gate) => gate.name === "evidence-valid");
    expect(evidenceGate?.verdict).toBe("fail");
    for (const line of lines) expect(line).not.toContain(SECRET);
    if (report.evidence !== null) {
      expect(JSON.stringify(report.evidence)).not.toContain(SECRET);
      expect(readFileSync(r.deps.evidencePath, "utf8")).not.toContain(SECRET);
    }
  } finally {
    r.cleanup();
  }
}, 180_000);

test("a wall clock that throws on the first read denies the evidence (audit #51 R1)", async () => {
  const r = rig({
    wallNow: () => {
      throw new Error("clock broke at start");
    },
  });
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(false);
    const gate = report.gates.find((entry) => entry.name === "evidence-valid");
    expect(gate?.verdict).toBe("fail");
    expect(gate?.reason).toContain("clock failed");
    expect(report.evidence).toBeNull();
    expect(existsSync(r.deps.evidencePath)).toBe(false);
  } finally {
    r.cleanup();
  }
}, 180_000);

test("a wall clock that throws on the last read still denies the evidence (audit #51 R1)", async () => {
  let calls = 0;
  const r = rig({
    wallNow: () => {
      calls += 1;
      if (calls === 1) return Date.now();
      throw new Error("clock broke at the end");
    },
  });
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(false);
    const gate = report.gates.find((entry) => entry.name === "evidence-valid");
    expect(gate?.verdict).toBe("fail");
    expect(gate?.reason).toContain("clock failed");
    expect(report.evidence).toBeNull();
    expect(existsSync(r.deps.evidencePath)).toBe(false);
  } finally {
    r.cleanup();
  }
}, 180_000);

test("a secret crossing the truncation boundary never survives as a fragment (audit #53 R2)", async () => {
  const SECRET = "synthetic-secret-value-1234567890";
  const clock = {
    now: () => performance.now(),
    sleep: async (): Promise<never> => {
      throw new Error(`${"y".repeat(290)}${SECRET}${"z".repeat(80)}`);
    },
  };
  const r = rig({ secrets: [SECRET] });
  Object.assign(r.deps, { clock });
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(false);
    for (const gate of report.gates) {
      expect(gate.reason ?? "").not.toContain(SECRET);
      // Even a 4-char fragment must be gone: cutting before redacting would leave "synt" behind (codex R2).
      expect(gate.reason ?? "").not.toContain(SECRET.slice(0, 4));
      expect((gate.reason ?? "").length).toBeLessThanOrEqual(300);
    }
    if (report.evidence !== null) {
      expect(JSON.stringify(report.evidence)).not.toContain(SECRET);
    }
  } finally {
    r.cleanup();
  }
}, 180_000);

test("the script entrypoint reports a redacted cause instead of discarding it (audit #53 R3)", async () => {
  const r = rig();
  try {
    const secretName = `sk-ant-oat01-${"A".repeat(40)}`;
    const blocker = join(r.root, secretName);
    writeFileSync(blocker, "not a directory\n");
    const script = resolve(import.meta.dir, "../../scripts/acceptance-f1d.ts");
    const done = Bun.spawnSync([process.execPath, script, "--repo", r.repo], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, TMPDIR: blocker },
    });
    const stderr = done.stderr.toString();
    expect(done.exitCode).toBe(1);
    expect(stderr).toContain("failed before completing");
    expect(stderr).toContain("cause:");
    expect(stderr).not.toContain(secretName);
    expect(stderr).not.toContain("sk-ant-oat01-");
  } finally {
    r.cleanup();
  }
}, 180_000);

test("a secret inside a failing git path never reaches the report (audit #53 R2, git path)", async () => {
  const SECRET = "synthetic-secret-value-1234567890";
  const r = rig({ secrets: [SECRET] });
  try {
    const missing = join(r.root, SECRET);
    const report = await runAcceptance({ ...r.deps, targetRepo: missing });
    expect(report.ok).toBe(false);
    for (const gate of report.gates) {
      expect(gate.reason ?? "").not.toContain(SECRET);
      expect(gate.reason ?? "").not.toContain(SECRET.slice(0, 4));
    }
  } finally {
    r.cleanup();
  }
}, 180_000);
