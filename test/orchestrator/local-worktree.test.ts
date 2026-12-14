import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LocalWorktree,
  RuntimeRefusal,
  type SandboxSpec,
  type TurnRequest,
} from "@patrolworks/orchestrator";
import {
  type Child,
  type ProcessPort,
  RealProcessPort,
  recordOptIn,
  revokeOptIn,
  systemClock,
  type TerminationSignal,
  type Unit,
} from "@patrolworks/platform";
import {
  assertRuntimeContract,
  FakeClock,
  FakeProcessPort,
  StaticHarness,
} from "@patrolworks/testing";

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
    harness: new StaticHarness("fake", [process.execPath, harness], {
      PATROL_FAKE_MODE: mode,
      ...env,
    }),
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

test("a malformed trust file is an invalid-trust refusal before any worktree (#31)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-invalid-"));
  try {
    // A file that exists, is 0600, and is not a trust file: the runtime must not read it as "no records".
    const trust = join(home, ".config/patrol/trust.json");
    mkdirSync(join(home, ".config/patrol"), { recursive: true });
    writeFileSync(trust, "{not json", { mode: 0o600 });

    const refused = runtime(ctx, home);
    await expect(refused.create(spec(ctx))).rejects.toMatchObject({ code: "invalid-trust" });
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(false);

    // A closed shape that carries a relative path is invalid too, and still refuses before the worktree.
    writeFileSync(
      trust,
      `${JSON.stringify({ version: 1, records: [{ path: "relative/repo", root: "a".repeat(40) }] })}\n`,
      { mode: 0o600 },
    );
    await expect(runtime(ctx, home).create(spec(ctx))).rejects.toMatchObject({
      code: "invalid-trust",
    });
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(false);

    // `recordOptIn` refuses to extend an invalid file instead of dropping the records it cannot read.
    expect(() => recordOptIn(home, ctx.repo, ctx.root)).toThrow(/must be absolute/);

    // The control: the same tree with a valid record creates the worktree, so both cases above are about the file.
    rmSync(trust);
    recordOptIn(home, ctx.repo, ctx.root);
    const trusted = runtime(ctx, home);
    await trusted.create(spec(ctx));
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(true);
    await trusted.destroy("s1");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("the opt-in is the only switch: revoking it refuses the runtime again (#59)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-revoke-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const trusted = runtime(ctx, home);
    await trusted.create(spec(ctx));
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(true);
    await trusted.destroy("s1");

    expect(await revokeOptIn(home, ctx.repo)).toEqual({ kind: "revoked", remaining: 0 });
    await expect(runtime(ctx, home).create(spec(ctx))).rejects.toMatchObject({
      code: "no-opt-in",
    });
    expect(existsSync(join(ctx.dir, "worktrees", "s1"))).toBe(false);

    // A second revoke of the same checkout is a refusal with zero effect, never a silent success.
    expect((await revokeOptIn(home, ctx.repo)).kind).toBe("not-recorded");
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
    await real.startTurn("s1", "t1", { argv: [process.execPath, harness], env: {} }, 5_000);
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
    // The child ignores SIGTERM: only the check of the owned group after the leader exits can find it.
    await real.startTurn(
      "s1",
      "t1",
      { argv: ["sh", "-c", `sh -c 'trap "" TERM; sleep 60' & exit 0`], env: {} },
      5_000,
    );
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

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

class PendingExitPort implements ProcessPort {
  signals: TerminationSignal[] = [];
  group = true;
  spawn(_unit: Unit, _env: Readonly<Record<string, string>>): Child {
    return { pid: 4242, identity: null, exited: new Promise<number>(() => {}) };
  }
  signalGroup(_child: Child, signal: TerminationSignal): void {
    this.signals.push(signal);
    this.group = false;
  }
  groupAlive(): boolean {
    return this.group;
  }
  probeGroup(): "alive" | "gone" {
    return this.group ? "alive" : "gone";
  }
}

class UnprovablePort implements ProcessPort {
  signals: TerminationSignal[] = [];
  attempts = 0;
  spawn(_unit: Unit, _env: Readonly<Record<string, string>>): Child {
    return { pid: 4343, identity: null, exited: new Promise<number>(() => {}) };
  }
  signalGroup(_child: Child, signal: TerminationSignal): void {
    // The probe runs before the signal in the real port; this double refuses the same way.
    this.attempts += 1;
    this.signals.push(signal);
    throw new Error("ps could not prove the group");
  }
  groupAlive(): boolean {
    throw new Error("ps could not prove the group");
  }
  probeGroup(): never {
    throw new Error("ps could not prove the group");
  }
}

test("a stop fails within the budget when the leader exit never resolves (B2)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-pending-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const real = new LocalWorktree({
      home,
      repo: ctx.repo,
      baseSha: ctx.base,
      harness: new StaticHarness("fake", ["sh", "-c", "true"]),
      clock: systemClock,
      process: new PendingExitPort(),
      rootDir: join(ctx.dir, "worktrees"),
      stopBudgetMs: 100,
    });
    await real.create(spec(ctx));
    await real.startTurn("s1", "t1", { argv: ["sh", "-c", "true"], env: {} }, 5_000);
    // The test bounds the stop itself: an unbounded wait would hang here, not fail at the harness's timeout.
    const stop = real.stopTurn("s1", "t1");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hung = new Promise<"hung">((resolve) => {
      timer = setTimeout(() => resolve("hung"), 2_000);
    });
    const settled = await Promise.race([
      stop.then(
        () => "settled" as const,
        () => "settled" as const,
      ),
      hung,
    ]);
    clearTimeout(timer);
    expect(settled).toBe("settled");
    await expect(stop).rejects.toThrow("leader exit was not observed");
    // Destroy surfaces the same failed teardown after it has removed the worktree and the home.
    await expect(real.destroy("s1")).rejects.toThrow("leader exit was not observed");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 10_000);

test("an unprovable group is a typed refusal and is never signalled (B2/A11)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-unproven-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const port = new UnprovablePort();
    const real = new LocalWorktree({
      home,
      repo: ctx.repo,
      baseSha: ctx.base,
      harness: new StaticHarness("fake", ["sh", "-c", "true"]),
      clock: systemClock,
      process: port,
      rootDir: join(ctx.dir, "worktrees"),
      stopBudgetMs: 100,
    });
    await real.create(spec(ctx));
    await real.startTurn("s1", "t1", { argv: ["sh", "-c", "true"], env: {} }, 5_000);
    const failure = await real.stopTurn("s1", "t1").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(RuntimeRefusal);
    expect((failure as RuntimeRefusal).code).toBe("group");
    expect((failure as RuntimeRefusal).cause).toBeInstanceOf(Error);
    expect(port.attempts).toBe(0);
    expect(port.signals).toHaveLength(0);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("a run that times out or aborts shares the teardown promise and returns with the group dead (B2)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-race-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    for (const mode of ["timeout", "abort"] as const) {
      const pidFile = join(ctx.dir, `pid-${mode}`);
      const real = new LocalWorktree({
        home,
        repo: ctx.repo,
        baseSha: ctx.base,
        harness: new StaticHarness("fake", [process.execPath, harness], {
          PATROL_FAKE_MODE: "ignore-term",
          PATROL_PID_FILE: pidFile,
        }),
        clock: systemClock,
        process: new RealProcessPort(),
        rootDir: join(ctx.dir, "worktrees"),
        stopBudgetMs: 500,
      });
      const controller = new AbortController();
      const running = real.run(
        {
          cardId: "c1",
          roundId: "r1",
          stage: "build",
          workspace: ctx.dir,
          task: { cardId: "c1" } as never,
          env: {},
          deadlineMs: mode === "timeout" ? 200 : 5_000,
        },
        controller.signal,
      );
      if (mode === "abort") {
        const until = performance.now() + 10_000;
        while (!existsSync(pidFile)) {
          if (performance.now() > until) throw new Error("the harness did not start");
          await Bun.sleep(10);
        }
        controller.abort();
      }
      const result = await running;
      expect(result.status).toBe("cancelled");
      const pid = Number(readFileSync(pidFile, "utf8"));
      expect(alive(pid)).toBe(false);
    }
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);

test("a late leader and a surviving child stop at absolute deadlines inside one budget (A12)", async () => {
  const ctx = repo();
  const home = mkdtempSync(join(tmpdir(), "patrol-lw-clock-"));
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    const clock = new FakeClock();
    const port = new FakeProcessPort();
    const real = new LocalWorktree({
      home,
      repo: ctx.repo,
      baseSha: ctx.base,
      harness: new StaticHarness("fake", ["sh", "-c", "true"]),
      clock,
      process: port,
      rootDir: join(ctx.dir, "worktrees"),
      stopBudgetMs: 100,
    });
    await real.create(spec(ctx));
    await real.startTurn("s1", "t1", { argv: ["sh", "-c", "true"], env: {} }, 5_000);
    const pid = 1000;
    port.ignoreTerm(pid);
    const start = clock.now();
    const stop = real.stopTurn("s1", "t1");
    let killedAt: number | null = null;
    for (let tick = 0; tick < 20 && killedAt === null; tick++) {
      clock.advance(10);
      if (clock.now() === 30) port.leaderExited(pid, 0);
      await Bun.sleep(1);
      if (port.groups.get(pid)?.signals.includes("SIGKILL")) killedAt = clock.now();
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hung = new Promise<"hung">((resolve) => {
      timer = setTimeout(() => resolve("hung"), 2_000);
    });
    const settled = await Promise.race([
      stop.then(
        () => "settled" as const,
        () => "settled" as const,
      ),
      hung,
    ]);
    clearTimeout(timer);
    expect(settled).toBe("settled");
    expect(await stop).toBe(true);
    expect(port.groups.get(pid)?.signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(killedAt).not.toBeNull();
    // The SIGKILL is at the absolute TERM deadline, not after a fresh budget following the late leader.
    expect((killedAt as number) - start).toBeLessThanOrEqual(60);
    expect(clock.now() - start).toBeLessThanOrEqual(100);
    expect(port.groups.get(pid)?.alive).toBe(false);
    await real.destroy("s1");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
}, 120_000);
