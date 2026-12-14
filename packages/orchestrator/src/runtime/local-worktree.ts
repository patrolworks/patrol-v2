import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import {
  type Clock,
  canonicalRepo,
  checkoutGitEnv,
  optInFor,
  type ProcessPort,
  readTrust,
  type Unit,
  unitEnv,
} from "@patrolworks/platform";
import type { HarnessAdapter } from "../harness/port.ts";
import {
  type HarnessCommand,
  type RecoveredSandbox,
  RuntimeRefusal,
  type SandboxSpec,
  type TurnIdentity,
  type TurnRequest,
  type TurnResult,
  type TurnRuntime,
  type TurnState,
} from "./port.ts";
import { identityOf, recordPath, recoverSandbox, writeRecord } from "./recovery.ts";

export type LocalWorktreeOptions = {
  /** The operator HOME that holds the trust record. */
  home: string;
  /** The target repository for `run`; `create` can name another one in its spec. */
  repo: string;
  baseSha: string;
  harness: HarnessAdapter;
  clock: Clock;
  process: ProcessPort;
  /** The parent of the worktrees; a temp directory when absent. */
  rootDir?: string;
  thirdPartyInputs?: boolean;
  stopBudgetMs?: number;
};

type Turn = {
  id: string;
  unit: Unit;
  child: ReturnType<ProcessPort["spawn"]>;
  started: number;
  ended: number | null;
  code: number | null;
  timedOut: boolean;
  timer: ReturnType<typeof setTimeout>;
  /** The one bounded teardown; every exit path awaits this same promise, in flight or settled (A12). */
  teardown: Promise<boolean> | null;
};

type Sandbox = {
  spec: SandboxSpec;
  dir: string;
  home: string;
  turns: Map<string, Turn>;
  lastTurn: string | null;
};

const LOG = ".patrol/turn.log";
const TASK = ".patrol/task.json";
const RESULT = ".patrol/result.json";

const git = (repo: string, args: readonly string[], home: string): string => {
  const done = Bun.spawnSync(["git", "-C", repo, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: checkoutGitEnv(home),
  });
  if (done.exitCode !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${done.stderr.toString()}`);
  return done.stdout.toString().trim();
};

const inside = (dir: string, path: string): string => {
  if (path.startsWith("/") || path.includes(".."))
    throw new Error(`a sandbox path must stay inside the worktree: ${path}`);
  const full = resolve(dir, path);
  if (full !== dir && !full.startsWith(`${dir}${sep}`))
    throw new Error(`a sandbox path must stay inside the worktree: ${path}`);
  return full;
};

/**
 * The real turn runtime: one disposable git worktree per sandbox, a temporary HOME, the explicit environment of the
 * unit port, a process group per turn, the deadline, and the SIGTERM → stop budget → SIGKILL teardown before the
 * worktree is removed. Trust, marker and third-party refusals happen before any worktree (A7, A11, A21).
 */
export class LocalWorktree implements TurnRuntime {
  readonly mode = "local-trusted";
  private readonly sandboxes = new Map<string, Sandbox>();
  private readonly stopBudgetMs: number;
  private readonly parent: string;

  constructor(private readonly options: LocalWorktreeOptions) {
    this.stopBudgetMs = options.stopBudgetMs ?? 2_000;
    this.parent = options.rootDir ?? join(options.home, ".local", "share", "patrol", "worktrees");
  }

  private recordPath(name: string): string {
    return recordPath(this.parent, name);
  }

  async create(spec: SandboxSpec): Promise<void> {
    if (this.sandboxes.has(spec.name)) throw new Error(`sandbox ${spec.name} already exists`);
    await this.refuseUnlessTrusted(spec);
    mkdirSync(this.parent, { recursive: true, mode: 0o700 });
    const dir = join(this.parent, spec.name);
    const home = `${dir}.home`;
    mkdirSync(home, { recursive: true, mode: 0o700 });
    try {
      git(this.options.repo, ["worktree", "add", "--detach", dir, spec.baseSha], this.options.home);
    } catch (error) {
      rmSync(home, { recursive: true, force: true });
      throw error;
    }
    this.sandboxes.set(spec.name, {
      spec,
      dir,
      home,
      turns: new Map(),
      lastTurn: null,
    });
    writeRecord(this.parent, {
      version: 1,
      name: spec.name,
      repo: spec.repo,
      base_sha: spec.baseSha,
      dir,
      home,
      pid: null,
      identity: null,
      started_at_ms: null,
      deadline_ms: null,
    });
  }

  private async refuseUnlessTrusted(spec: SandboxSpec): Promise<void> {
    if (!existsSync(spec.repo))
      throw new RuntimeRefusal("the repository does not exist", "no-opt-in");
    const trust = await readTrust(this.options.home);
    if (trust.kind === "invalid") throw new RuntimeRefusal(trust.reason, "invalid-trust");
    if (trust.kind === "absent")
      throw new RuntimeRefusal("the repository has no operator opt-in", "no-opt-in");
    const root = git(this.options.repo, ["rev-list", "--max-parents=0", "HEAD"], this.options.home);
    if (optInFor(trust.records, spec.repo, root) === null)
      throw new RuntimeRefusal("the repository is not opted in for this root", "no-opt-in");
    if (existsSync(join(spec.repo, ".patrol", "third-party")))
      throw new RuntimeRefusal("the repository carries third-party inputs", "marker");
    if (spec.thirdPartyInputs === true || this.options.thirdPartyInputs === true)
      throw new RuntimeRefusal("third-party inputs need OpenShell", "third-party");
    const base = Bun.spawnSync(
      ["git", "-C", spec.repo, "rev-parse", "--verify", `${spec.baseSha}^{commit}`],
      {
        stdout: "ignore",
        stderr: "ignore",
        env: checkoutGitEnv(this.options.home),
      },
    );
    if (base.exitCode !== 0) throw new RuntimeRefusal("the base is not a commit", "base");
    if (canonicalRepo(spec.repo) !== canonicalRepo(this.options.repo))
      throw new RuntimeRefusal(
        "the sandbox repository differs from the configured one",
        "no-opt-in",
      );
  }

  private sandbox(name: string): Sandbox {
    const found = this.sandboxes.get(name);
    if (found === undefined) throw new Error(`sandbox ${name} does not exist`);
    return found;
  }

  async putFile(name: string, path: string, data: Uint8Array): Promise<void> {
    const sandbox = this.sandbox(name);
    const full = inside(sandbox.dir, path);
    mkdirSync(dirname(full), { recursive: true, mode: 0o700 });
    writeFileSync(full, data, { mode: 0o600 });
  }

  async getFile(name: string, path: string, maxBytes: number): Promise<Uint8Array> {
    const sandbox = this.sandbox(name);
    const full = inside(sandbox.dir, path);
    const info = statSync(full);
    if (!info.isFile()) throw new Error(`${path} is not a file`);
    const data = readFileSync(full);
    if (data.byteLength > maxBytes) throw new Error(`${path} is larger than ${maxBytes} bytes`);
    return data;
  }

  workspace(name: string): string {
    return this.sandbox(name).dir;
  }

  async startTurn(
    name: string,
    turnId: string,
    command: HarnessCommand,
    deadlineMs: number,
  ): Promise<void> {
    const sandbox = this.sandbox(name);
    if (sandbox.turns.get(turnId) !== undefined) throw new Error(`turn ${turnId} already started`);
    const log = join(sandbox.dir, LOG);
    mkdirSync(dirname(log), { recursive: true, mode: 0o700 });
    const unit: Unit = {
      name: `${name}:${turnId}`,
      argv: [...command.argv],
      env: {
        ...command.env,
        ...sandbox.spec.env,
        // The adapter's credential and git guards are reserved: a card cannot override them. HOME and the log
        // stay last (A4, A10).
        ...Object.fromEntries(
          Object.entries(command.env).filter(
            ([key]) =>
              key === "CLAUDE_CODE_OAUTH_TOKEN" ||
              key === "GIT_TERMINAL_PROMPT" ||
              key.startsWith("GIT_CONFIG_"),
          ),
        ),
        HOME: sandbox.home,
        PATROL_TURN_LOG: log,
      },
      cwd: sandbox.dir,
      ports: [],
      stopBudgetMs: this.stopBudgetMs,
    };
    const child = this.options.process.spawn(unit, unitEnv(unit));
    writeRecord(this.parent, {
      version: 1,
      name,
      repo: sandbox.spec.repo,
      base_sha: sandbox.spec.baseSha,
      dir: sandbox.dir,
      home: sandbox.home,
      pid: child.pid,
      identity: child.identity,
      started_at_ms: this.options.clock.now(),
      deadline_ms: deadlineMs,
    });
    const turn: Turn = {
      id: turnId,
      unit,
      child,
      started: this.options.clock.now(),
      ended: null,
      code: null,
      timedOut: false,
      timer: setTimeout(() => {
        turn.timedOut = true;
        // The timer only starts the one teardown; run's finally awaits it through destroy, even on rejection.
        void this.stopTurn(name, turnId).catch(() => undefined);
      }, deadlineMs),
      teardown: null,
    };
    void child.exited.then((code) => {
      turn.code = code;
      turn.ended = this.options.clock.now();
      clearTimeout(turn.timer);
    });
    sandbox.turns.set(turnId, turn);
    sandbox.lastTurn = turnId;
  }

  async turnState(name: string, turnId: string): Promise<TurnState> {
    const sandbox = this.sandboxes.get(name);
    if (sandbox === undefined)
      return {
        state: "missing",
        exit_code: null,
        timed_out: false,
        started: null,
        ended: null,
        group_alive: false,
      };
    const turn = sandbox.turns.get(turnId);
    if (turn === undefined)
      return {
        state: "missing",
        exit_code: null,
        timed_out: false,
        started: null,
        ended: null,
        group_alive: false,
      };
    return {
      state: turn.code === null ? "running" : "exited",
      exit_code: turn.code,
      timed_out: turn.timedOut,
      started: turn.started,
      ended: turn.ended,
      group_alive: this.groupAlive(turn),
    };
  }

  async *follow(name: string, path: string, offset: number): AsyncIterable<Uint8Array> {
    const sandbox = this.sandbox(name);
    const full = inside(sandbox.dir, path);
    let position = offset;
    for (;;) {
      if (existsSync(full)) {
        const data = readFileSync(full);
        if (data.byteLength > position) {
          yield data.subarray(position);
          position = data.byteLength;
        }
      }
      const last = sandbox.lastTurn;
      if (last === null) return;
      const state = await this.turnState(name, last);
      if (state.state === "exited" && position >= (existsSync(full) ? statSync(full).size : 0))
        return;
      await this.options.clock.sleep(10);
    }
  }

  /** A probe/EPERM error is not "the group is gone": it is a typed failure, and the group is never signalled. */
  private groupAlive(turn: Turn): boolean {
    try {
      return this.options.process.groupAlive(turn.child);
    } catch (error) {
      throw new RuntimeRefusal("the process group cannot be proven ours", "group", {
        cause: error,
      });
    }
  }

  private groupRefusal(cause?: unknown): RuntimeRefusal {
    return new RuntimeRefusal("the process group cannot be proven ours", "group", { cause });
  }

  /**
   * The one stop. A concurrent timer, abort or destroy awaits the promise already stored on the turn instead of
   * starting a second teardown (A12); the promise stays after it settles so a later destroy still sees its failure.
   */
  async stopTurn(name: string, turnId: string): Promise<boolean> {
    const sandbox = this.sandbox(name);
    const turn = sandbox.turns.get(turnId);
    if (turn === undefined) return false;
    if (turn.teardown !== null) {
      await turn.teardown;
      return false;
    }
    const alive = this.groupAlive(turn);
    if (turn.code !== null && !alive) return false;
    const teardown = this.teardownTurn(name, turnId, turn);
    turn.teardown = teardown;
    return teardown;
  }

  private async teardownTurn(name: string, turnId: string, turn: Turn): Promise<boolean> {
    const failures: unknown[] = [];
    let unproven = false;
    const refuse = (error?: unknown): void => {
      failures.push(error instanceof RuntimeRefusal ? error : this.groupRefusal(error));
      unproven = true;
    };
    /** The identity gate runs before any signal; a failure refuses and signals nothing. */
    const signal = (value: "SIGTERM" | "SIGKILL"): boolean => {
      try {
        this.options.process.signalGroup(turn.child, value);
        return true;
      } catch (error) {
        refuse(error);
        return false;
      }
    };
    // One stop starts one clock: the TERM grace and the hard limit are absolute, so no wait restarts a budget.
    const start = this.options.clock.now();
    const termUntil = start + Math.floor(turn.unit.stopBudgetMs / 2);
    const hardUntil = start + turn.unit.stopBudgetMs;
    /** The leader must be reaped before the group is probed: a zombie leader refuses `kill(-pgid, 0)` with EPERM. */
    const leaderExitedWithin = async (deadline: number): Promise<boolean> => {
      if (turn.code !== null) return true;
      const left = Math.max(0, deadline - this.options.clock.now());
      return Promise.race([
        turn.child.exited.then(() => true),
        this.options.clock.sleep(left).then(() => false),
      ]);
    };
    const groupGoneWithin = async (deadline: number): Promise<boolean> => {
      for (;;) {
        let gone: boolean;
        try {
          gone = !this.groupAlive(turn);
        } catch (error) {
          refuse(error);
          return false;
        }
        if (gone) return true;
        if (this.options.clock.now() >= deadline) return false;
        await this.options.clock.sleep(10);
      }
    };

    let killed = false;
    let exited = false;
    let gone = false;
    if (signal("SIGTERM")) {
      exited = await leaderExitedWithin(termUntil);
      if (!exited) {
        killed = true;
        if (signal("SIGKILL")) exited = await leaderExitedWithin(hardUntil);
      }
      if (!unproven && exited) {
        gone = await groupGoneWithin(killed ? hardUntil : termUntil);
        if (!gone && !unproven && !killed) {
          killed = true;
          if (signal("SIGKILL")) gone = await groupGoneWithin(hardUntil);
        }
      }
    }
    if (!unproven && !exited)
      failures.push(new Error("the leader exit was not observed within the stop budget"));
    if (!unproven && exited && !gone)
      failures.push(new Error(`the process group of ${name}:${turnId} survived the stop`));
    turn.ended = this.options.clock.now();
    clearTimeout(turn.timer);
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, "the turn teardown failed");
    return true;
  }

  turnIdentity(name: string, turnId: string): TurnIdentity | null {
    return identityOf(this.sandbox(name).turns, turnId);
  }

  async recover(name: string): Promise<RecoveredSandbox> {
    const recovered = await recoverSandbox(
      {
        parent: this.parent,
        repo: this.options.repo,
        home: this.options.home,
        clock: this.options.clock,
        process: this.options.process,
        stopBudgetMs: this.stopBudgetMs,
        removeWorktree: (dir) => {
          git(this.options.repo, ["worktree", "remove", "--force", dir], this.options.home);
        },
      },
      name,
    );
    this.sandboxes.delete(name);
    return recovered;
  }

  async destroy(name: string): Promise<void> {
    const sandbox = this.sandbox(name);
    const failures: unknown[] = [];
    // Every turn is awaited, including one whose teardown is in flight: the stored promise is the teardown.
    for (const turn of sandbox.turns.values()) {
      try {
        await this.stopTurn(name, turn.id);
      } catch (error) {
        failures.push(error);
      }
    }
    try {
      git(this.options.repo, ["worktree", "remove", "--force", sandbox.dir], this.options.home);
    } catch (error) {
      failures.push(error);
    }
    try {
      rmSync(sandbox.dir, { recursive: true, force: true });
      rmSync(sandbox.home, { recursive: true, force: true });
      rmSync(this.recordPath(name), { force: true });
      this.sandboxes.delete(name);
    } catch (error) {
      failures.push(error);
    }
    if (existsSync(sandbox.dir))
      failures.push(new Error(`the worktree ${sandbox.dir} still exists`));
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, "the sandbox destroy failed");
  }

  async run(request: TurnRequest, signal: AbortSignal): Promise<TurnResult> {
    if (signal.aborted) return { status: "cancelled", reason: "aborted", mode: this.mode };
    const name = `turn-${request.cardId}-${request.roundId}`;
    await this.create({ name, repo: this.options.repo, baseSha: this.options.baseSha });
    const abort = (): void => {
      // The abort only starts the one teardown; destroy in the finally awaits it and surfaces any failure.
      void this.stopTurn(name, name).catch(() => undefined);
    };
    signal.addEventListener("abort", abort, { once: true });
    try {
      await this.putFile(name, TASK, new TextEncoder().encode(JSON.stringify(request.task)));
      const command = await this.options.harness.command(request.task);
      await this.startTurn(name, name, command, request.deadlineMs);
      const until = this.options.clock.now() + request.deadlineMs;
      for (;;) {
        const state = await this.turnState(name, name);
        if (state.state === "exited" || state.timed_out) break;
        if (signal.aborted) break;
        if (this.options.clock.now() > until) {
          await this.stopTurn(name, name);
          break;
        }
        await this.options.clock.sleep(10);
      }
      const state = await this.turnState(name, name);
      let result: unknown;
      if (existsSync(join(this.sandbox(name).dir, RESULT))) {
        try {
          result = JSON.parse(
            new TextDecoder().decode(await this.getFile(name, RESULT, 1_000_000)),
          );
        } catch {
          result = undefined;
        }
      }
      if (signal.aborted || state.timed_out)
        return { status: "cancelled", reason: "aborted or timed out", mode: this.mode, result };
      if (state.exit_code !== 0)
        return {
          status: "failed",
          reason: `the harness exited ${state.exit_code}`,
          mode: this.mode,
          result,
        };
      if (result === undefined)
        return { status: "failed", reason: "the harness wrote no valid result", mode: this.mode };
      return { status: "completed", reason: "", mode: this.mode, result };
    } finally {
      signal.removeEventListener("abort", abort);
      if (this.sandboxes.has(name)) await this.destroy(name);
    }
  }
}
