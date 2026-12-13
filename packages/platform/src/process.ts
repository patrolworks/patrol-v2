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

export interface ProcessPort {
  spawn(unit: Unit, env: Readonly<Record<string, string>>): Child;
  signalGroup(child: Child, signal: TerminationSignal): void;
  /** True while the recorded group exists and its leader still matches, or the live handle owns a group whose leader exited. */
  groupAlive(child: Child): boolean;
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

/** The two platform calls the port makes; the adapter boundary takes a backend so a test can refuse one of them. */
export type ProcessOps = {
  kill(pid: number, signal: TerminationSignal | 0): void;
  probe(pid: number): Probe;
};

const realOps: ProcessOps = {
  kill: (pid, signal) => process.kill(pid, signal),
  probe: probeProcess,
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
        // macOS refuses signal 0 when the group holds only a zombie leader. A live member of our own group
        // would have accepted it, so EPERM plus a dead leader is "nothing live": answer gone, signal nothing.
        const leader = this.ops.probe(pid);
        if (leader.kind === "gone") return false;
        if (leader.kind === "failure")
          throw new Error(`process group ${pid} cannot be probed`, { cause: leader.error });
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
      // The group signal is the only proof of membership; a refused group is never replaced by a PID snapshot.
      throw new Error(`process group ${child.pid} refused ${signal}`, { cause: error });
    }
  }

  groupAlive(child: Child): boolean {
    if (!this.groupPresent(child.pid)) return false;
    this.identityMatches(child);
    return true;
  }
}
