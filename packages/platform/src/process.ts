import { UNIT_PATH, type Unit } from "./unit.ts";

export type TerminationSignal = "SIGTERM" | "SIGKILL";

/** The members of a process group; macOS can refuse `kill(-pgid, 0)` with EPERM once the leader has exited. */
const groupMembers = (pgid: number): number[] => {
  const done = Bun.spawnSync(["ps", "-A", "-o", "pid=,pgid="], {
    env: { PATH: UNIT_PATH },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (done.exitCode !== 0)
    throw new Error(`ps could not list the process groups: ${done.stderr.toString()}`);
  return done.stdout
    .toString()
    .split("\n")
    .flatMap((line) => {
      const [pid, group] = line.trim().split(/\s+/);
      return Number(group) === pgid && Number(pid) > 0 ? [Number(pid)] : [];
    });
};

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

export class RealProcessPort implements ProcessPort {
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
    const identity = probeProcess(child.pid);
    if (identity.kind === "failure") {
      try {
        process.kill(-child.pid, "SIGKILL");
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
    const current = probeProcess(child.pid);
    if (current.kind === "failure") throw current.error;
    // A gone leader is not a gone group: this handle still owns the non-empty group (A11, live handle).
    if (current.kind === "gone") return true;
    if (current.identity !== child.identity)
      throw new Error(`process group ${child.pid} no longer has the identity recorded at spawn`);
    return true;
  }

  /**
   * A live handle is the identity (A11): the pgid cannot be reused while the group is non-empty, so a member found
   * after the leader exited is ours. macOS can refuse `kill(-pgid, 0)` with EPERM once the leader exited, so the
   * process table answers that case; an unreadable table or any other error is a typed failure, never "gone".
   */
  private groupPresent(pid: number): boolean {
    try {
      process.kill(-pid, 0);
      return true;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return false;
      if (code === "EPERM") return groupMembers(pid).length > 0;
      throw new Error(`process group ${pid} cannot be proven`, { cause: error });
    }
  }

  signalGroup(child: Child, signal: TerminationSignal): void {
    this.identityMatches(child);
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return;
      if (code !== "EPERM") throw error;
      // The group is ours (the handle above) but the group signal was refused: signal each proven member.
      for (const member of groupMembers(child.pid)) {
        try {
          process.kill(member, signal);
        } catch (memberError) {
          if ((memberError as NodeJS.ErrnoException).code !== "ESRCH") throw memberError;
        }
      }
    }
  }

  groupAlive(child: Child): boolean {
    if (!this.groupPresent(child.pid)) return false;
    this.identityMatches(child);
    return true;
  }
}
