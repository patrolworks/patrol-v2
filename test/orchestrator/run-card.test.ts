import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCard } from "@patrolworks/orchestrator";
import { recordOptIn, systemClock } from "@patrolworks/platform";
import { FakeTurnRuntime, StaticHarness } from "@patrolworks/testing";

const PERSONA = join(import.meta.dir, "../../content/personas/developer");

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
      clock: systemClock,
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
      clock: systemClock,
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
