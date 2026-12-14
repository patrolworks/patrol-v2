import { UNIT_PATH, type Unit } from "./unit.ts";

export type TerminationSignal = "SIGTERM" | "SIGKILL";

export type Child = {
  pid: number;
  /**
   * The start time captured at spawn; null means the leader exited before the probe. The command name is not part of
   * the identity: macOS changes it to `(bun)` and then `<defunct>` while the process exits, so only the start time is
   * stable across its whole life.
   */
  identity: string | null;
  exited: Promise<number>;
};

export type GroupProof = "alive" | "gone" | "unproven";

export interface ProcessPort {
  spawn(unit: Unit, env: Readonly<Record<string, string>>): Child;
  signalGroup(child: Child, signal: TerminationSignal): void;
  /** True while the recorded group exists and its leader still matches, or the live handle owns a group whose leader exited. */
  groupAlive(child: Child): boolean;
  /** The strict proof for a recovered group, before any signal; `unproven` is a typed refusal. */
  probeGroup(child: Child): GroupProof;
}

type Probe =
  | { kind: "identity"; identity: string }
  | { kind: "gone" }
  | { kind: "failure"; error: Error };

export function probeProcess(pid: number): Probe {
  let result: ReturnType<typeof Bun.spawnSync>;
  try {
    result = Bun.spawnSync(["ps", "-o", "lstart=,stat=", "-p", String(pid)], {
      env: { PATH: UNIT_PATH },
      stdout: "pipe",
      stderr: "pipe",
    });
  } catch (error) {
    return { kind: "failure", error: error instanceof Error ? error : new Error(String(error)) };
  }
  const out = (result.stdout?.toString() ?? "").trim();
  if (result.exitCode === 0 && out !== "") {
    const stat = out.split(/\s+/).pop() ?? "";
    // A zombie has exited and waits to be reaped: it is gone, not a different process (macOS keeps its PID).
    if (stat.startsWith("Z") || stat.startsWith("X")) return { kind: "gone" };
    return { kind: "identity", identity: out.replace(/\s+\S+$/, "") };
  }
  if (result.exitCode === 1 && out === "") return { kind: "gone" };
  return {
    kind: "failure",
    error: new Error(`ps could not prove the identity of process ${pid}`),
  };
}

/** The platform calls the port makes; the adapter boundary takes a backend so a test can refuse one of them. */
export type ProcessOps = {
  kill(pid: number, signal: TerminationSignal | 0): void;
  probe(pid: number): Probe;
  /** The state of every member of a process group, read only after `EPERM` refuses a signal 0; null means it vanished. */
  groupStats(pgid: number): string[] | null;
};

const realOps: ProcessOps = {
  kill: (pid, signal) => process.kill(pid, signal),
  probe: probeProcess,
  groupStats: (pgid) => {
    const done = Bun.spawnSync(["ps", "-g", String(pgid), "-o", "stat="], {
      env: { PATH: UNIT_PATH },
      stdout: "pipe",
      stderr: "pipe",
    });
    if (done.exitCode !== 0) {
      // ps prints nothing for a group that vanished between the refused signal and this read; anything it
      // complains about is a table it could not read, which is a typed failure, never "gone".
      if (done.stderr.toString().trim() === "") return null;
      throw new Error(`ps could not list the members of process group ${pgid}`, {
        cause: new Error(done.stderr.toString()),
      });
    }
    return done.stdout
      .toString()
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
  },
};

export class RealProcessPort implements ProcessPort {
  constructor(private readonly ops: ProcessOps = realOps) {}

  spawn(unit: Unit, env: Readonly<Record<string, string>>): Child {
    const options = {
      cwd: unit.cwd,
      env: { ...env },
      detached: true,
      stdout: "ignore",
      stderr: "ignore",
      stdin: "ignore",
    } as Parameters<typeof Bun.spawn>[1] & { detached: boolean };
    const child = Bun.spawn([...unit.argv], options);
    if (child.pid <= 0) throw new Error(`unit ${unit.name} has no process group`);
    const identity = this.ops.probe(child.pid);
    if (identity.kind === "failure") {
      try {
        this.ops.kill(-child.pid, "SIGKILL");
      } catch (killError) {
        throw new AggregateError(
          [identity.error, killError],
          "the process identity failed and its group could not be killed",
        );
      }
      throw identity.error;
    }
    // A leader that exits before the probe is a live group handle, not a reason to lose ownership.
    return {
      pid: child.pid,
      identity: identity.kind === "identity" ? identity.identity : null,
      exited: child.exited,
    };
  }

  private identityMatches(child: Child): boolean {
    if (child.identity === null) return true;
    const current = this.ops.probe(child.pid);
    if (current.kind === "failure") throw current.error;
    // A gone leader is not a gone group: this handle still owns the non-empty group (A11, live handle).
    if (current.kind === "gone") return true;
    if (current.identity !== child.identity)
      throw new Error(`process group ${child.pid} no longer has the identity recorded at spawn`);
    return true;
  }

  /**
   * A live handle is the identity (A11); the pgid cannot be reused while the group is non-empty. `EPERM` is neither
   * "gone" nor a licence to signal PIDs read from a snapshot: it is a typed failure.
   */
  private groupPresent(pid: number): boolean {
    try {
      this.ops.kill(-pid, 0);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return false;
      if (code === "EPERM") {
        // macOS refuses signal 0 for a zombie-only group. A live member with another real uid also refuses it:
        // the group is gone only when it has no live member, read from the process table without signalling.
        const stats = this.ops.groupStats(pid);
        if (stats === null) return false;
        const live = stats.filter((stat) => !stat.startsWith("Z") && !stat.startsWith("X"));
        if (live.length === 0) return false;
        // macOS marks a member trying to exit with the E flag (for example `?NE`); it is present, keep polling.
        if (live.every((stat) => stat.includes("E"))) return true;
        throw new Error(`process group ${pid} has members the process cannot signal`, {
          cause: error,
        });
      }
      throw new Error(`process group ${pid} cannot be proven`, { cause: error });
    }
  }

  signalGroup(child: Child, signal: TerminationSignal): void {
    this.identityMatches(child);
    try {
      this.ops.kill(-child.pid, signal);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return;
      if (code === "EPERM") {
        // A zombie-only group (or one whose members are all exiting) refuses the group signal: there is nothing
        // live to signal. Only a non-exiting member the process cannot signal is a typed failure.
        const stats = this.ops.groupStats(child.pid);
        if (stats === null) return;
        const live = stats.filter((stat) => !stat.startsWith("Z") && !stat.startsWith("X"));
        if (live.length === 0 || live.every((stat) => stat.includes("E"))) return;
      }
      // The group signal is the only proof of membership; a refused group is never replaced by a PID snapshot.
      throw new Error(`process group ${child.pid} refused ${signal}`, { cause: error });
    }
  }

  groupAlive(child: Child): boolean {
    if (!this.groupPresent(child.pid)) return false;
    this.identityMatches(child);
    return true;
  }

  probeGroup(child: Child): GroupProof {
    let present: boolean;
    try {
      present = this.groupPresent(child.pid);
    } catch {
      return "unproven";
    }
    if (!present) return "gone";
    const current = this.ops.probe(child.pid);
    if (current.kind === "failure") return "unproven";
    if (current.kind === "identity")
      return child.identity !== null && current.identity === child.identity ? "alive" : "unproven";
    let stats: string[] | null;
    try {
      stats = this.ops.groupStats(child.pid);
    } catch {
      return "unproven";
    }
    if (stats === null) return "gone";
    const live = stats.filter((stat) => !stat.startsWith("Z") && !stat.startsWith("X"));
    return live.length === 0 || live.every((stat) => stat.includes("E")) ? "gone" : "unproven";
  }
}
