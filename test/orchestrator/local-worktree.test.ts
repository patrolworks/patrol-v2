import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalWorktree, type SandboxSpec, type TurnRequest } from "@patrolworks/orchestrator";
import { RealProcessPort, recordOptIn, systemClock } from "@patrolworks/platform";
import { assertRuntimeContract } from "@patrolworks/testing";

const harness = join(import.meta.dir, "..", "support", "fake-harness.ts");

const git = (cwd: string, args: readonly string[]): string => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: cwd },
  });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

function repo(): { dir: string; repo: string; base: string; root: string } {
  const dir = mkdtempSync(join(tmpdir(), "patrol-lw-"));
  const path = join(dir, "repo");
  mkdirSync(path, { recursive: true });
  git(path, ["init", "-b", "main"]);
  git(path, ["config", "user.email", "test@example.test"]);
  git(path, ["config", "user.name", "test"]);
  writeFileSync(join(path, "a.txt"), "a\n");
  git(path, ["add", "a.txt"]);
  git(path, ["commit", "-m", "base"]);
  return {
    dir,
    repo: path,
    base: git(path, ["rev-parse", "HEAD"]),
    root: git(path, ["rev-list", "--max-parents=0", "HEAD"]),
  };
}

function runtime(
  ctx: ReturnType<typeof repo>,
  home: string,
  mode = "happy",
  env: Record<string, string> = {},
): LocalWorktree {
  return new LocalWorktree({
    home,
    repo: ctx.repo,
    baseSha: ctx.base,
    harness: { argv: [process.execPath, harness], env: { PATROL_FAKE_MODE: mode, ...env } },
    clock: systemClock,
    process: new RealProcessPort(),
    rootDir: join(ctx.dir, "worktrees"),
    stopBudgetMs: 1_000,
  });
}

const spec = (ctx: ReturnType<typeof repo>, name = "s1"): SandboxSpec => ({
  name,
  repo: ctx.repo,
  baseSha: ctx.base,
});

test("the real runtime follows the shared contract", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-home-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const real = runtime(ctx, home);
    await assertRuntimeContract(real, spec(ctx), { output: "hello" });
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(false);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("trust, marker and third-party refusals happen before any worktree (B1)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-refuse-"));
  try {
    const noTrust = runtime(ctx, home);
    await expect(noTrust.create(spec(ctx))).rejects.toMatchObject({ code: "no-opt-in" });
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(false);

    recordOptIn(home, ctx.repo, ctx.root);
    const marker = runtime(ctx, home);
    mkdirSync(join(ctx.repo, ".patrol"), { recursive: true });
    writeFileSync(join(ctx.repo, ".patrol", "third-party"), "third-party\n");
    await expect(marker.create(spec(ctx))).rejects.toMatchObject({ code: "marker" });
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(false);
    rmSync(join(ctx.repo, ".patrol"), { recursive: true, force: true });

    const flag = runtime(ctx, home);
    await expect(flag.create({ ...spec(ctx), thirdPartyInputs: true })).rejects.toMatchObject({
      code: "third-party",
    });
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(false);

    const wrongRoot = mkdtempSync(join(tmpdir(), "patrol-lw-root-"));
    try {
      recordOptIn(wrongRoot, ctx.repo, "b".repeat(40));
      await expect(runtime(ctx, wrongRoot).create(spec(ctx))).rejects.toMatchObject({
        code: "no-opt-in",
      });
    } finally {
      rmSync(wrongRoot, { recursive: true, force: true });
    }
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("a turn that ignores SIGTERM is escalated to SIGKILL and the worktree is removed (B2)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-teardown-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const real = runtime(ctx, home, "ignore-term");
    await real.create(spec(ctx));
    await real.startTurn("s1", "t1", [process.execPath, harness], 5_000);
    expect((await real.turnState("s1", "t1")).state).toBe("running");
    expect(await real.stopTurn("s1", "t1")).toBe(true);
    expect((await real.turnState("s1", "t1")).state).toBe("exited");
    await real.destroy("s1");
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(false);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("run reads the fake harness result and declares local-trusted", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-run-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const real = runtime(ctx, home);
    const request: TurnRequest = {
      cardId: "c1",
      roundId: "r1",
      stage: "build",
      workspace: ctx.dir,
      task: { cardId: "c1" } as never,
      env: {},
      deadlineMs: 5_000,
    };
    const result = await real.run(request, new AbortController().signal);
    expect(result.status).toBe("completed");
    expect(result.reason).toBe("");
    expect(result.mode).toBe("local-trusted");
    const payload = result.result as { status: string; card: string; home: string };
    expect(payload.status).toBe("done");
    expect(payload.card).toBe("c1");
    expect(payload.home).not.toBe("/operator-home");
    expect(payload.home).toContain("worktrees");
    expect(existsSync(join(ctx.dir, "worktrees", "turn-c1-r1"))).toBe(false);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("a turn with no result or invalid JSON is failed, not completed (B1)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-result-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const request: TurnRequest = {
      cardId: "c1",
      roundId: "r1",
      stage: "build",
      workspace: ctx.dir,
      task: { cardId: "c1" } as never,
      env: {},
      deadlineMs: 5_000,
    };
    for (const mode of ["no-result", "bad-result"]) {
      const real = runtime(ctx, home, mode);
      const result = await real.run(request, new AbortController().signal);
      expect(result.status).toBe("failed");
      expect(result.reason).toContain("result");
      expect(existsSync(join(ctx.dir, "worktrees", "turn-c1-r1"))).toBe(false);
    }
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("destroy cleans the home and the entry even when the worktree removal fails (B2)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-destroy-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const real = runtime(ctx, home);
    await real.create(spec(ctx));
    const dir = join(ctx.dir, "worktrees", "s1");
    const sandboxHome = `${dir}.home`;
    rmSync(dir, { recursive: true, force: true });
    writeFileSync(dir, "not a worktree\n");
    await expect(real.destroy("s1")).rejects.toThrow();
    expect(existsSync(sandboxHome)).toBe(false);
    await expect(real.destroy("s1")).rejects.toThrow("does not exist");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("a leader that exits with a surviving child is torn down and the group is proven gone (B2)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-survivor-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const real = runtime(ctx, home);
    await real.create(spec(ctx));
    await real.startTurn("s1", "t1", ["sh", "-c", "sleep 60 & exit 0"], 5_000);
    const deadline = performance.now() + 10_000;
    for (;;) {
      const state = await real.turnState("s1", "t1");
      if (state.state === "exited") break;
      if (performance.now() > deadline) throw new Error("the leader did not exit");
      await Bun.sleep(10);
    }
    const before = await real.turnState("s1", "t1");
    expect(before.state).toBe("exited");
    expect(before.group_alive).toBe(true);
    expect(await real.stopTurn("s1", "t1")).toBe(true);
    expect((await real.turnState("s1", "t1")).group_alive).toBe(false);
    await real.destroy("s1");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("a harness HOME cannot override the scratch HOME (A4/A21)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-env-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const real = runtime(ctx, home, "happy", { HOME: "/operator-home" });
    const result = await real.run(
      {
        cardId: "c1",
        roundId: "r1",
        stage: "build",
        workspace: ctx.dir,
        task: { cardId: "c1" } as never,
        env: {},
        deadlineMs: 5_000,
      },
      new AbortController().signal,
    );
    const payload = result.result as { home: string };
    expect(payload.home).not.toBe("/operator-home");
    expect(payload.home).toContain("worktrees");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);
