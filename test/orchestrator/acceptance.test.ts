import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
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
import {
  buildRunEvidence,
  readLocalForgeRef,
  runAcceptance,
  writeRunEvidence,
} from "@patrolworks/orchestrator";
import { RealProcessPort, systemClock, validateEvidence } from "@patrolworks/platform";

const PERSONA = resolve(import.meta.dir, "../../content/personas/developer");
const SHA = /^[0-9a-f]{40}$/;

function rig() {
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
  const deps = {
    operatorHome: join(root, "operator-home"),
    targetRepo: repo,
    personaDir: PERSONA,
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
  };
  return { root, repo, base, deps, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

test("the prepared acceptance runs end to end: persona, trust, turn, forge, kill/resume, evidence", async () => {
  const r = rig();
  try {
    const report = await runAcceptance(r.deps);
    expect(report.ok).toBe(true);
    expect(report.gates.map((gate) => `${gate.name}:${gate.verdict}`)).toEqual([
      "persona-digest:pass",
      "trust-opt-in:pass",
      "turn-complete:pass",
      "forge-publish:pass",
      "kill-resume:pass",
      "no-orphans:pass",
      "evidence-valid:pass",
    ]);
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

test("without the trust record the gates fail typed and no evidence is fabricated", async () => {
  const r = rig();
  try {
    const report = await runAcceptance({ ...r.deps, recordTrust: false });
    expect(report.ok).toBe(false);
    const byName = new Map(report.gates.map((gate) => [gate.name, gate.verdict]));
    expect(byName.get("persona-digest")).toBe("pass");
    expect(byName.get("trust-opt-in")).toBe("fail");
    expect(byName.get("turn-complete")).toBe("fail");
    expect(byName.get("evidence-valid")).toBe("fail");
    expect(report.evidence).toBeNull();
    expect(report.headSha).toBeNull();
    expect(existsSync(r.deps.evidencePath)).toBe(false);
    expect(readdirSync(r.deps.workRootDir)).toEqual([]);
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
