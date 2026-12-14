import type { GatePolicy, Rules } from "@patrolworks/kernel";
import type { Clock } from "@patrolworks/platform";
import type { HarnessAdapter } from "../harness/port.ts";
import type { AgentRuntime } from "../runtime/port.ts";
import type { Store } from "../store/db.ts";
import { ReconcileError } from "./errors.ts";
import type { CiPort, ForgePort } from "./ports.ts";
import { turnBoundMs } from "./timing.ts";

/** Everything one loop instance reads; the composition root supplies it (A3). */
export type LoopDeps = {
  store: Store;
  runtime: AgentRuntime;
  forge: ForgePort;
  ci: CiPort;
  clock: Clock;
  rules: Rules;
  /** The one repository of F1; a card's `repo` must equal it (the opt-in binds the path). */
  repo: string;
  profile: { name: string; sha256: string };
  /** The verified rubric: the keys and the bare digest, plus the whole document the reviewer reads. */
  rubric: { categories: readonly string[]; sha256: string; document?: unknown };
  /** The harness adapter that builds one turn's command (the adapter's env carries the credential). */
  harness: HarnessAdapter;
  /** The operator HOME the git commit environment uses; never written. */
  home: string;
  gatePolicy?: GatePolicy;
  owner?: string;
  deadlineMs?: number;
  leaseTtlMs?: number;
  pollMs?: number;
};

export const F1_GATES: GatePolicy = {
  required_sections: ["Problem", "Requirements"],
  max_spec_bytes: 16_384,
  max_plan_bytes: 32_768,
};

/** The resolved loop context: explicit defaults, one owner name, one clock. */
export type LoopContext = Omit<
  LoopDeps,
  "owner" | "gatePolicy" | "deadlineMs" | "leaseTtlMs" | "pollMs"
> & {
  owner: string;
  gatePolicy: GatePolicy;
  deadlineMs: number;
  leaseTtlMs: number;
  pollMs: number;
};

export function loopContext(deps: LoopDeps): LoopContext {
  const resolved: LoopContext = {
    ...deps,
    owner: deps.owner ?? `loop-${process.pid}`,
    gatePolicy: deps.gatePolicy ?? F1_GATES,
    deadlineMs: deps.deadlineMs ?? 120_000,
    leaseTtlMs: deps.leaseTtlMs ?? 300_000,
    pollMs: deps.pollMs ?? 20,
  };
  // One turn, deadline and stop budget included, must stay inside the lease it holds (A19).
  if (turnBoundMs(resolved.deadlineMs) >= resolved.leaseTtlMs)
    throw new ReconcileError("the turn bound must stay inside the lease TTL", "lease");
  return resolved;
}
