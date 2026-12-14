import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { Clock, ProcessPort } from "@patrolworks/platform";
import {
  type RecoveredSandbox,
  RuntimeRefusal as Refusal,
  type RuntimeRefusal,
  type TurnIdentity,
} from "./port.ts";

export type RecoveryPorts = {
  parent: string;
  repo: string;
  home: string;
  clock: Clock;
  process: ProcessPort;
  stopBudgetMs: number;
  /** The runtime's proven worktree removal (git with the declared env). */
  removeWorktree: (dir: string) => void;
};

export const recordPath = (parent: string, name: string): string =>
  join(parent, `${name}.record.json`);

/** Writes the `0600` record atomically: temp + rename, so a reader never sees a partial file. */
export function writeRecord(parent: string, record: Record<string, unknown>): void {
  const path = recordPath(parent, String(record.name));
  const temp = `${path}.tmp`;
  writeFileSync(temp, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  renameSync(temp, path);
}

type StoredRecord = {
  version?: unknown;
  name?: unknown;
  repo?: unknown;
  dir?: unknown;
  home?: unknown;
  pid?: unknown;
  identity?: unknown;
};

/**
 * Recovers a sandbox this process did not spawn: the `0600` record, the containment check, the identity proven
 * before a signal, the bounded teardown, the result read and the removal. A missing identity is `group`, never a
 * blind signal (A11, C1).
 */
export async function recoverSandbox(
  ports: RecoveryPorts,
  name: string,
): Promise<RecoveredSandbox> {
  const path = recordPath(ports.parent, name);
  if (!existsSync(path)) return { result: null };
  const info = lstatSync(path);
  if (!info.isFile() || (info.mode & 0o777) !== 0o600)
    throw new Refusal("the sandbox record is not a 0600 file", "group");
  let record: StoredRecord;
  try {
    record = JSON.parse(readFileSync(path, "utf8")) as StoredRecord;
  } catch (error) {
    throw new Refusal("the sandbox record is invalid", "group", { cause: error });
  }
  const base = resolve(ports.parent);
  const dir = typeof record.dir === "string" ? resolve(record.dir) : "";
  const home = typeof record.home === "string" ? resolve(record.home) : "";
  if (
    record.version !== 1 ||
    record.name !== name ||
    record.repo !== ports.repo ||
    !dir.startsWith(`${base}${sep}`) ||
    !home.startsWith(`${base}${sep}`) ||
    dir === home
  )
    throw new Refusal("the sandbox record is not proven ours", "group");
  if (typeof record.pid !== "number" || typeof record.identity !== "string")
    throw new Refusal("the sandbox has no recorded identity", "group");
  const child = { pid: record.pid, identity: record.identity, exited: Promise.resolve(0) };
  let proof: "alive" | "gone" | "unproven";
  try {
    proof = ports.process.probeGroup(child);
  } catch (error) {
    throw new Refusal("the recorded group cannot be proven", "group", { cause: error });
  }
  if (proof === "unproven")
    throw new Refusal("the recorded group's identity cannot be proven", "group");
  const start = ports.clock.now();
  const termUntil = start + Math.floor(ports.stopBudgetMs / 2);
  const hardUntil = start + ports.stopBudgetMs;
  const signal = (value: "SIGTERM" | "SIGKILL"): void => {
    try {
      ports.process.signalGroup(child, value);
    } catch (error) {
      throw new Refusal("the recorded group cannot be proven", "group", { cause: error });
    }
  };
  const gone = async (deadline: number): Promise<boolean> => {
    for (;;) {
      let alive: boolean;
      try {
        alive = ports.process.groupAlive(child);
      } catch (error) {
        throw new Refusal("the recorded group cannot be proven", "group", { cause: error });
      }
      if (!alive) return true;
      if (ports.clock.now() >= deadline) return false;
      await ports.clock.sleep(10);
    }
  };
  let goneNow = proof === "gone";
  if (!goneNow) {
    signal("SIGTERM");
    goneNow = await gone(termUntil);
  }
  if (!goneNow) {
    signal("SIGKILL");
    goneNow = await gone(hardUntil);
  }
  if (!goneNow) throw new Refusal("the recovered group survived the stop", "group");
  const resultPath = join(dir, ".patrol/result.json");
  const result = existsSync(resultPath) ? readFileSync(resultPath, "utf8") : null;
  const failures: unknown[] = [];
  try {
    ports.removeWorktree(dir);
  } catch (error) {
    failures.push(error);
  }
  try {
    rmSync(dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(path, { force: true });
  } catch (error) {
    failures.push(error);
  }
  if (existsSync(dir)) failures.push(new Error(`the worktree ${dir} still exists`));
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "the sandbox recovery failed");
  return { result };
}

/** The live identity of a turn in this process, for the row written after the spawn, C1. */
export const identityOf = (
  turns: ReadonlyMap<string, { child: { pid: number; identity: string | null } }>,
  turnId: string,
): TurnIdentity | null => {
  const turn = turns.get(turnId);
  return turn === undefined ? null : { pid: turn.child.pid, identity: turn.child.identity };
};

export type { RuntimeRefusal };
