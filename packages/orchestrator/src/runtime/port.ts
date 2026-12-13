import type { Stage, TaskEnvelope } from "@patrolworks/kernel";

/** What one turn needs; the runtime decides how to isolate it (the F1b `local-worktree` implements this). */
export type TurnRequest = {
  cardId: string;
  roundId: string;
  stage: Stage;
  workspace: string;
  task: TaskEnvelope;
  env: Readonly<Record<string, string>>;
  deadlineMs: number;
};

export type TurnOutcome = "completed" | "failed" | "cancelled";

/** One turn's child: the argv and the explicit environment the harness adapter built for this dispatch. */
export type HarnessCommand = { argv: readonly string[]; env: Readonly<Record<string, string>> };

export type TurnResult = {
  status: TurnOutcome;
  reason: string;
  result?: unknown;
  /** The isolation the runtime declares; the F1 `local-trusted` is the only mode. */
  mode: "local-trusted";
  branch?: string;
  head?: string;
};

export type SandboxPhase = "missing" | "ready" | "failed";

export type SandboxSpec = {
  name: string;
  repo: string;
  baseSha: string;
  env?: Readonly<Record<string, string>>;
  /** The operator-side third-party flag; refused outside OpenShell. */
  thirdPartyInputs?: boolean;
};

export type TurnState = {
  state: "missing" | "running" | "exited";
  exit_code: number | null;
  timed_out: boolean;
  started: number | null;
  ended: number | null;
  /** The leader can exit while a child in its group survives; teardown is proven by this, not by the leader. */
  group_alive: boolean;
};

export type RefusalCode =
  | "no-opt-in"
  | "invalid-trust"
  | "third-party"
  | "marker"
  | "base"
  | "group";

/** A typed refusal before an effect: trust, third-party, marker, a base that is not a commit, or an unprovable group. */
export class RuntimeRefusal extends Error {
  constructor(
    message: string,
    readonly code: RefusalCode,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "RuntimeRefusal";
  }
}

/**
 * The sandbox runtime port (the F1 subset of the omni adapter port): create a sandbox from a repository and a base,
 * put and read files, start a detached turn, read it live, stop and destroy it. The `local-worktree` is the real
 * implementation; the fake is in `packages/testing`.
 */
export interface AgentRuntime {
  /** The isolation the runtime declares. The F1 runtime is `local-trusted`; the off switch is `disabled`. */
  readonly mode: "local-trusted" | "disabled";
  create(spec: SandboxSpec): Promise<void>;
  putFile(name: string, path: string, data: Uint8Array): Promise<void>;
  getFile(name: string, path: string, maxBytes: number): Promise<Uint8Array>;
  /**
   * The live workspace of a sandbox, for an adapter that snapshots it (the local forge commits the build). It is a
   * live handle: it is never stored or used after `destroy` (class 22, A11).
   */
  workspace(name: string): string;
  startTurn(
    name: string,
    turnId: string,
    command: HarnessCommand,
    deadlineMs: number,
  ): Promise<void>;
  turnState(name: string, turnId: string): Promise<TurnState>;
  follow(name: string, path: string, offset: number): AsyncIterable<Uint8Array>;
  stopTurn(name: string, turnId: string): Promise<boolean>;
  destroy(name: string): Promise<void>;
}

/** The turn composition the loop uses: one turn in, one validated outcome out. */
export interface TurnRuntime extends AgentRuntime {
  run(request: TurnRequest, signal: AbortSignal): Promise<TurnResult>;
}
