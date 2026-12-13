import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openStore } from "@patrolworks/orchestrator";

const worker = join(import.meta.dir, "..", "support", "store-worker.ts");
const CLIENTS = 20;
/** A loaded 2-vCPU runner may start twenty Bun processes slowly; the window is bounded but generous (issue #43). */
const BARRIER_TIMEOUT_MS = 120_000;
const RESULT_TIMEOUT_MS = 120_000;

type Claimed = { round: string; owner: string; until: number } | null;
type Counted = { value: number } | null;

const waitFor = async (predicate: () => boolean, ms: number): Promise<boolean> => {
  const end = performance.now() + ms;
  let ready = false;
  while (performance.now() < end) {
    if (predicate()) {
      ready = true;
      break;
    }
    await Bun.sleep(5);
  }
  return ready && predicate();
};

const files = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

async function race<T>(dir: string, mode: "claim" | "count"): Promise<T[]> {
  const barrier = join(dir, `barrier-${mode}`);
  const out = join(dir, `out-${mode}`);
  mkdirSync(barrier, { recursive: true });
  mkdirSync(out, { recursive: true });
  const children = Array.from({ length: CLIENTS }, (_, index) =>
    Bun.spawn(
      [process.execPath, worker, mode, join(dir, "p.db"), barrier, out, `${mode}-${index}`],
      { stdout: "ignore", stderr: "ignore" },
    ),
  );
  const reap = async (): Promise<void> => {
    for (const child of children) {
      if (child.exitCode === null) child.kill();
    }
    await Promise.all(children.map((child) => child.exited));
  };
  const ready = (): number => files(barrier).filter((name) => name.startsWith("ready-")).length;
  const exited = (): string =>
    children
      .filter((child) => child.exitCode !== null)
      .map((child) => `pid ${child.pid} exited ${child.exitCode}`)
      .join(", ");
  try {
    if (!(await waitFor(() => ready() === CLIENTS || exited() !== "", BARRIER_TIMEOUT_MS))) {
      throw new Error(
        `not every client reached the ready barrier: ${ready()}/${CLIENTS} ready; ${exited() || "none exited"}`,
      );
    }
    if (exited() !== "") throw new Error(`a client exited before go: ${exited()}`);
    writeFileSync(join(barrier, "go"), "");
    if (!(await waitFor(() => files(out).length === CLIENTS, RESULT_TIMEOUT_MS))) {
      throw new Error(
        `not every client wrote its result: ${files(out).length}/${CLIENTS} results; ${exited() || "none exited"}`,
      );
    }
    await Promise.all(children.map((child) => child.exited));
    return files(out)
      .sort()
      .map((name) => JSON.parse(readFileSync(join(out, name), "utf8")) as T);
  } finally {
    await reap();
  }
}

test("20 clients ready/go: one claim winner and the counter exactly 1..20", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-race-"));
  try {
    const seed = openStore(join(dir, "p.db"), { nowMs: 0 });
    seed.tx(() => {
      seed.q.run(
        "insert into cards (id, repo, title, state, stage, round, updated_at_ms, created_at_ms) values ('c1', 'patrolworks/patrol', 'a card', 'idle', 'spec', 0, 1000, 1000)",
      );
      seed.q.run(
        "insert into rounds (id, card_id, state, created_at_ms) values ('r1', 'c1', 'pending', 1000)",
      );
      seed.q.run("insert into counters (key, value) values ('c', 0)");
    });
    seed.close();

    const claimed = await race<Claimed>(dir, "claim");
    const winners = claimed.filter((value): value is NonNullable<Claimed> => value !== null);
    expect(winners).toHaveLength(1);
    const winner = winners[0];
    if (winner === undefined) throw new Error("the claim had no winner");
    const reader = openStore(join(dir, "p.db"), { readonly: true });
    expect(
      reader.q.get<{ lease_owner: string }>("select lease_owner from rounds where id = 'r1'"),
    ).toEqual({ lease_owner: winner.owner });
    reader.close();

    const counted = await race<Counted>(dir, "count");
    const values = counted.map((value) => value?.value ?? 0).sort((a, b) => a - b);
    expect(values).toEqual(Array.from({ length: CLIENTS }, (_, index) => index + 1));
    const after = openStore(join(dir, "p.db"), { readonly: true });
    expect(after.q.get<{ value: number }>("select value from counters where key = 'c'")).toEqual({
      value: CLIENTS,
    });
    after.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 240_000);
