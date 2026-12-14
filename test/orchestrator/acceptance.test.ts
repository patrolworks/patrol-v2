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
import { RealProcessPort, recordOptIn, systemClock, validateEvidence } from "@patrolworks/platform";
import {
  buildRunEvidence,
  runAcceptance,
  writeRunEvidence,
} from "../../scripts/acceptance/harness.ts";

const PERSONA = resolve(import.meta.dir, "../../content/personas/developer");
const SHA = /^[0-9a-f]{40}$/;

function rig(options?: { trust?: boolean; personaDir?: string; longMode?: string }) {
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
  if (options?.trust !== false) recordOptIn(operatorHome, repo, rootCommit);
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
    wallNow: () => Date.now(),
    process: new RealProcessPort(),
    workRootDir: join(root, "worktrees"),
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
    expect(existsSync(r.deps.workRootDir)).toBe(false);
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
