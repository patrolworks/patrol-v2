import { UNIT_PATH, type Unit } from "./unit.ts";

export type TerminationSignal = "SIGTERM" | "SIGKILL";

export type Child = {
  pid: number;
  /** Start time + command captured at spawn; null means the leader exited before the probe. */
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
    result = Bun.spawnSync(["ps", "-o", "lstart=,comm=", "-p", String(pid)], {
      env: { PATH: UNIT_PATH },
      stdout: "pipe",
      stderr: "pipe",
    });
  } catch (error) {
    return { kind: "failure", error: error instanceof Error ? error : new Error(String(error)) };
  }
  const out = (result.stdout?.toString() ?? "").trim();
  if (result.exitCode === 0 && out !== "") return { kind: "identity", identity: out };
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
    if (current.kind === "gone") return true;
    if (current.identity !== child.identity)
      throw new Error(`process group ${child.pid} no longer has the identity recorded at spawn`);
    return true;
  }

  signalGroup(child: Child, signal: TerminationSignal): void {
    this.identityMatches(child);
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }

  groupAlive(child: Child): boolean {
    try {
      process.kill(-child.pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
      throw new Error(`process group ${child.pid} cannot be proven ours`, { cause: error });
    }
    this.identityMatches(child);
    return true;
  }
}
