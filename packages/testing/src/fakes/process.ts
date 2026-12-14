import type { Child, Clock, ProcessPort, TerminationSignal, Unit } from "@patrolworks/platform";

type Timer = {
  at: number;
  resolve: () => void;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
};

export class FakeClock implements Clock {
  private nowMs = 0;
  private timers: Timer[] = [];

  now(): number {
    return this.nowMs;
  }

  sleep(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const timer: Timer = { at: this.nowMs + ms, resolve, signal, onAbort: undefined };
      if (signal) {
        timer.onAbort = () => {
          this.timers = this.timers.filter((item) => item !== timer);
          resolve();
        };
        signal.addEventListener("abort", timer.onAbort, { once: true });
      }
      this.timers.push(timer);
    });
  }

  advance(ms: number): void {
    this.nowMs += ms;
    const due = this.timers.filter((timer) => timer.at <= this.nowMs);
    this.timers = this.timers.filter((timer) => timer.at > this.nowMs);
    for (const timer of due) {
      timer.signal?.removeEventListener("abort", timer.onAbort as () => void);
      timer.resolve();
    }
  }
}

type Group = {
  alive: boolean;
  identity: string;
  signals: TerminationSignal[];
  exit: (code: number) => void;
  leaderExit: (code: number) => void;
  ignoreTerm: boolean;
};

export class FakeProcessPort implements ProcessPort {
  readonly groups = new Map<number, Group>();
  readonly spawns: { unit: Unit; env: Readonly<Record<string, string>> }[] = [];
  readonly failNames = new Set<string>();
  beforeSpawn?: (unit: Unit) => void;
  private nextPid = 1000;
  failNextSpawn = false;

  spawn(unit: Unit, env: Readonly<Record<string, string>>): Child {
    this.beforeSpawn?.(unit);
    if (this.failNextSpawn || this.failNames.has(unit.name)) {
      this.failNextSpawn = false;
      throw new Error("spawn failed");
    }
    const pid = this.nextPid++;
    this.spawns.push({ unit, env });
    let resolveExit: (code: number) => void = () => {};
    const exited = new Promise<number>((resolve) => {
      resolveExit = resolve;
    });
    const identity = `fake:${pid}`;
    const group: Group = {
      alive: true,
      identity,
      signals: [],
      ignoreTerm: false,
      exit: (code) => {
        if (!group.alive) return;
        group.alive = false;
        resolveExit(code);
      },
      leaderExit: (code) => {
        resolveExit(code);
      },
    };
    this.groups.set(pid, group);
    return { pid, identity, exited };
  }

  signalGroup(child: Child, signal: TerminationSignal): void {
    const group = this.groups.get(child.pid);
    if (!group || group.identity !== child.identity)
      throw new Error(`unknown process group ${child.pid}`);
    group.signals.push(signal);
    if (signal === "SIGKILL" || (signal === "SIGTERM" && !group.ignoreTerm)) group.exit(137);
  }

  groupAlive(child: Child): boolean {
    const group = this.groups.get(child.pid);
    if (!group) return false;
    if (group.identity !== child.identity)
      throw new Error(`process group ${child.pid} identity changed`);
    return group.alive;
  }

  probeGroup(child: Child): "alive" | "gone" | "unproven" {
    const group = this.groups.get(child.pid);
    if (!group) return "gone";
    if (group.identity !== child.identity) return "unproven";
    return group.alive ? "alive" : "gone";
  }

  exit(pid: number, code: number): void {
    this.groups.get(pid)?.exit(code);
  }

  recycle(pid: number): void {
    const group = this.groups.get(pid);
    if (group) group.identity = `recycled:${pid}`;
  }

  childOf(pid: number): Child {
    const group = this.groups.get(pid);
    if (!group) throw new Error(`unknown process group ${pid}`);
    return { pid, identity: group.identity, exited: Promise.resolve(0) };
  }

  leaderExited(pid: number, code: number): void {
    this.groups.get(pid)?.leaderExit(code);
  }

  ignoreTerm(pid: number): void {
    const group = this.groups.get(pid);
    if (group) group.ignoreTerm = true;
  }
}
