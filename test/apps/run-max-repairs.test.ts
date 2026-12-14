import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorktree } from "@patrolworks/orchestrator";
import { run } from "@patrolworks/patrol";
import { type Clock, RealProcessPort, recordOptIn } from "@patrolworks/platform";
import { StaticHarness } from "@patrolworks/testing";

const PERSONA = join(import.meta.dir, "../../content/personas/developer");
const HARNESS = join(import.meta.dir, "../support/fake-harness.ts");

/** A clock whose reading is fixed and whose sleep is real: the loop's barriers need a real wait, not a fake one. */
const clock: Clock = { now: () => 1_700_000_000_000, sleep: (ms) => Bun.sleep(ms) };

/** Counts every turn the loop starts, so the repair budget is observed instead of inferred from the card state. */
class CountingWorktree extends LocalWorktree {
  started: string[] = [];

  override async startTurn(...args: Parameters<LocalWorktree["startTurn"]>): Promise<void> {
    this.started.push(args[1]);
    await super.startTurn(...args);
  }
}

function git(cwd: string, args: readonly string[]): string {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: cwd },
  });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
}

/**
 * The real `patrol run` wiring for one card. `maxRepairs` is handed to the CLI as the composition root hands it
 * (`deps.run.rules`), and the fake harness omits the spec output on every turn, so a gate refusal is permanent: the
 * only way the card stops is a typed block, and the only thing that bounds the turns is the configured repair limit.
 */
function rig(maxRepairs: number) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "patrol-max-repairs-")));
  const repo = join(dir, "repo");
  mkdirSync(repo);
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.invalid"]);
  git(repo, ["config", "user.name", "test"]);
  writeFileSync(join(repo, "a.txt"), "a\n");
  git(repo, ["add", "a.txt"]);
  git(repo, ["commit", "-qm", "base"]);
  const base = git(repo, ["rev-parse", "HEAD"]);
  const home = join(dir, "home");
  mkdirSync(home);
  recordOptIn(home, repo, git(repo, ["rev-list", "--max-parents=0", "HEAD"]));
  const harness = new StaticHarness("fake", [process.execPath, HARNESS], {
    PATROL_FAKE_MODE: "missing-output",
  });
  const runtime = new CountingWorktree({
    home,
    repo,
    baseSha: base,
    harness,
    clock,
    process: new RealProcessPort(),
    rootDir: join(dir, "worktrees"),
    stopBudgetMs: 500,
  });
  const lines: string[] = [];
  const brief = join(dir, "brief.md");
  writeFileSync(brief, "# Brief\n\nThe card must run end to end.\n");
  const deps = {
    home,
    cwd: repo,
    version: "0.0.0-test",
    mode: "local-trusted" as const,
    sink: {
      write(_stream: "stdout" | "stderr", text: string) {
        lines.push(text);
      },
    },
    run: {
      harness,
      runtime,
      personaDir: PERSONA,
      storePath: join(dir, "state.db"),
      forgeDir: join(dir, "forge.git"),
      rubric: { categories: ["correctness"], sha256: "c".repeat(64) },
      rules: { max_review_attempts: 2, maxRepairs },
    },
  };
  return {
    deps,
    runtime,
    brief,
    out: () => lines.join(""),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

test("maxRepairs 0 from the config reaches runCard: the spec refusal gets no repair turn (#74 C2)", async () => {
  const r = rig(0);
  try {
    const code = await run(["run", "c74", "--brief", r.brief], r.deps);
    // The gate refuses the spec on its first turn, the budget forbids a repair, so the card blocks after one turn.
    expect(r.runtime.started).toHaveLength(1);
    expect(r.out()).toContain("the card settled at blocked");
    expect(code).toBe(1);
  } finally {
    r.cleanup();
  }
}, 180_000);

test("near-miss: maxRepairs 2 from the config runs two repair turns and never a third (#74 C2)", async () => {
  const r = rig(2);
  try {
    const code = await run(["run", "c74", "--brief", r.brief], r.deps);
    // The refusal is permanent, so the loop spends exactly the two repairs it was given and stops: a third turn fails.
    expect(r.runtime.started).toHaveLength(3);
    expect(r.runtime.started.slice(1).map((id) => id.split("#").at(-1))).toEqual([
      "repair-1",
      "repair-2",
    ]);
    expect(r.out()).toContain("the card settled at blocked");
    expect(code).toBe(1);
  } finally {
    r.cleanup();
  }
}, 180_000);
