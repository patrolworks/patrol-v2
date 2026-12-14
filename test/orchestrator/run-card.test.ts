import { expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorktree, loadRubric, readLocalForgeRef, runCard } from "@patrolworks/orchestrator";
import { type Clock, RealProcessPort, recordOptIn } from "@patrolworks/platform";
import { FakeTurnRuntime, StaticHarness } from "@patrolworks/testing";

const PERSONA = join(import.meta.dir, "../../content/personas/developer");
const HARNESS = join(import.meta.dir, "../support/fake-harness.ts");

/** A clock whose reading is fixed and whose sleep is real: the loop's barriers need a real wait, not a fake one. */
const clock: Clock = { now: () => 1_700_000_000_000, sleep: (ms) => Bun.sleep(ms) };

function repo(): { dir: string; root: string; base: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "patrol-runcard-")));
  const git = (args: readonly string[]): string => {
    const done = Bun.spawnSync(["git", "-C", dir, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", HOME: dir },
    });
    if (done.exitCode !== 0) throw new Error(done.stderr.toString());
    return done.stdout.toString().trim();
  };
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "test@example.invalid"]);
  git(["config", "user.name", "test"]);
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(["add", "a.txt"]);
  git(["commit", "-qm", "base"]);
  return {
    dir,
    root: git(["rev-list", "--max-parents=0", "HEAD"]),
    base: git(["rev-parse", "HEAD"]),
  };
}

test("a run refuses before any effect when the opt-in is missing (#59)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-runcard-home2-"));
  const target = repo();
  const work = mkdtempSync(join(tmpdir(), "patrol-runcard-work2-"));
  try {
    const report = await runCard({
      card: { id: "c2", title: "T", brief: "the brief", baseSha: target.base },
      home,
      repo: target.dir,
      storePath: join(work, "state.db"),
      forgeDir: join(work, "forge.git"),
      evidencePath: join(work, "evidence.json"),
      personaDir: PERSONA,
      harness: new StaticHarness("stub", ["true"], {}, "0.0.0-test"),
      runtime: new FakeTurnRuntime("hello"),
      clock,
      rubric: { categories: ["correctness"], sha256: "c".repeat(64) },
    });
    expect(report.refusal).toContain("no-opt-in");
    expect(report.gates).toEqual([]);
    expect(existsSync(join(work, "state.db"))).toBe(false);
    expect(existsSync(join(work, "forge.git"))).toBe(false);
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
}, 180_000);

test("a run refuses a repository that carries a remote, before any worktree (#59)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-runcard-home3-"));
  const target = repo();
  const work = mkdtempSync(join(tmpdir(), "patrol-runcard-work3-"));
  try {
    recordOptIn(home, target.dir, target.root);
    Bun.spawnSync(
      ["git", "-C", target.dir, "remote", "add", "origin", "https://example.invalid/r.git"],
      {
        stdout: "pipe",
        stderr: "pipe",
        env: { PATH: process.env.PATH ?? "", HOME: target.dir },
      },
    );
    const report = await runCard({
      card: { id: "c3", title: "T", brief: "the brief", baseSha: target.base },
      home,
      repo: target.dir,
      storePath: join(work, "state.db"),
      forgeDir: join(work, "forge.git"),
      evidencePath: join(work, "evidence.json"),
      personaDir: PERSONA,
      harness: new StaticHarness("stub", ["true"], {}, "0.0.0-test"),
      runtime: new FakeTurnRuntime("hello"),
      clock,
      rubric: { categories: ["correctness"], sha256: "c".repeat(64) },
    });
    expect(report.refusal).toContain("remotes");
    expect(existsSync(join(work, "state.db"))).toBe(false);
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
}, 60_000);

test("a run refuses an invalid persona bundle before opening the store (A1a)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-runcard-home4-"));
  const target = repo();
  const work = mkdtempSync(join(tmpdir(), "patrol-runcard-work4-"));
  try {
    recordOptIn(home, target.dir, target.root);
    const report = await runCard({
      card: { id: "c4", title: "T", brief: "the brief", baseSha: target.base },
      home,
      repo: target.dir,
      storePath: join(work, "state.db"),
      forgeDir: join(work, "forge.git"),
      evidencePath: join(work, "evidence.json"),
      personaDir: join(import.meta.dir, "../support/persona-a1a/invalid-unknown-key"),
      harness: new StaticHarness("stub", ["true"], {}, "0.0.0-test"),
      runtime: new FakeTurnRuntime("hello"),
      clock,
      rubric: { categories: ["correctness"], sha256: "c".repeat(64) },
    });
    expect(report.refusal).toContain("persona");
    expect(report.gates).toEqual([]);
    expect(existsSync(join(work, "state.db"))).toBe(false);
    expect(existsSync(join(work, "evidence.json"))).toBe(false);
    expect(existsSync(join(work, "forge.git"))).toBe(false);
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
}, 60_000);

test("a run gives the reviewer the whole rubric, not only the keys (R)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-runcard-rubric-home-"));
  const target = repo();
  const work = mkdtempSync(join(tmpdir(), "patrol-runcard-rubric-work-"));
  try {
    recordOptIn(home, target.dir, target.root);
    const read = await loadRubric(join(import.meta.dir, "../../content/rubrics/review"));
    if (read.kind !== "ok") throw new Error(`the content rubric is ${read.kind}`);
    const harness = new StaticHarness("fake", [process.execPath, HARNESS], {
      PATROL_FAKE_MODE: "happy",
      PATROL_FAKE_RUBRIC: "full",
    });
    const runtime = new LocalWorktree({
      home,
      repo: target.dir,
      baseSha: target.base,
      harness,
      clock,
      process: new RealProcessPort(),
      rootDir: join(work, "worktrees"),
      stopBudgetMs: 500,
    });
    const report = await runCard({
      card: { id: "c5", title: "T", brief: "the brief", baseSha: target.base },
      home,
      repo: target.dir,
      storePath: join(work, "state.db"),
      forgeDir: join(work, "forge.git"),
      evidencePath: join(work, "evidence.json"),
      personaDir: PERSONA,
      harness,
      runtime,
      clock,
      rubric: {
        categories: Object.keys(read.rubric.document.categories),
        sha256: read.rubric.digest,
        document: read.rubric.document,
      },
      deadlineMs: 10_000,
    });
    // The fake reviewer exits 42 when it receives names only, so awaiting_ci proves the full document was written.
    expect(report.state).toBe("awaiting_ci");
    expect(report.ok).toBe(true);
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
}, 180_000);

test("a run reaches awaiting_ci, publishes the branch and writes the evidence with ci: not-run (#59 R1)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-runcard-happy-home-"));
  const target = repo();
  const work = mkdtempSync(join(tmpdir(), "patrol-runcard-happy-work-"));
  try {
    recordOptIn(home, target.dir, target.root);
    const harness = new StaticHarness("fake", [process.execPath, HARNESS], {
      PATROL_FAKE_MODE: "happy",
    });
    const runtime = new LocalWorktree({
      home,
      repo: target.dir,
      baseSha: target.base,
      harness,
      clock,
      process: new RealProcessPort(),
      rootDir: join(work, "worktrees"),
      stopBudgetMs: 500,
    });
    const evidencePath = join(work, "evidence.json");
    const report = await runCard({
      card: { id: "c1", title: "T", brief: "the brief", baseSha: target.base },
      home,
      repo: target.dir,
      storePath: join(work, "state.db"),
      forgeDir: join(work, "forge.git"),
      evidencePath,
      personaDir: PERSONA,
      harness,
      runtime,
      clock,
      rubric: { categories: ["correctness", "tests"], sha256: "c".repeat(64) },
      deadlineMs: 10_000,
    });

    // The card stops at awaiting_ci and the run records the gates it could prove, with ci: not-run.
    expect(report.state).toBe("awaiting_ci");
    expect(report.ok).toBe(true);
    expect(report.gates).toEqual([
      { name: "persona-digest", verdict: "pass" },
      { name: "turn-complete", verdict: "pass" },
      { name: "forge-publish", verdict: "pass" },
      { name: "ci", verdict: "not-run" },
      { name: "evidence-valid", verdict: "pass" },
    ]);

    // The forge carries the branch the evidence names, and the artifact is curated and 0600.
    const ref = await readLocalForgeRef(join(work, "forge.git"), "patrol/c1/build");
    expect(ref.kind).toBe("present");
    if (ref.kind === "present") expect(report.headSha).toBe(ref.sha);
    expect(statSync(evidencePath).mode & 0o777).toBe(0o600);
    const evidence = JSON.parse(readFileSync(evidencePath, "utf8")) as {
      kind: string;
      gates: { name: string; verdict: string }[];
      head_sha: string;
      persona: { digest: string };
      duration_ms: number;
    };
    expect(evidence.kind).toBe("run");
    expect(report.headSha).not.toBeNull();
    expect(evidence.head_sha).toBe(report.headSha as string);
    expect(evidence.gates).toContainEqual({ name: "ci", verdict: "not-run" });
    expect(evidence.persona.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
  } finally {
    rmSync(target.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(work, { recursive: true, force: true });
  }
}, 180_000);
