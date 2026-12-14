import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  HarnessCommand,
  SandboxSpec,
  TurnRequest,
  TurnResult,
  TurnRuntime,
  TurnState,
} from "@patrolworks/orchestrator";

type Sandbox = {
  dir: string;
  files: Map<string, Uint8Array>;
  state: TurnState;
};

/** The in-memory runtime: the same port as `local-worktree`, with no worktree and no process. */
export class FakeTurnRuntime implements TurnRuntime {
  readonly mode = "local-trusted";
  readonly requests: TurnRequest[] = [];
  result: TurnResult = { status: "completed", reason: "", result: {}, mode: "local-trusted" };
  private readonly sandboxes = new Map<string, Sandbox>();
  private readonly output: string;

  constructor(output = "ok") {
    this.output = output;
  }

  async run(request: TurnRequest, signal: AbortSignal): Promise<TurnResult> {
    if (signal.aborted) return { status: "cancelled", reason: "aborted", mode: this.mode };
    this.requests.push(request);
    return this.result;
  }

  async create(spec: SandboxSpec): Promise<void> {
    this.sandboxes.set(spec.name, {
      dir: join(tmpdir(), "patrol-fake-runtime", spec.name),
      files: new Map(),
      state: {
        state: "missing",
        exit_code: null,
        timed_out: false,
        started: null,
        ended: null,
        group_alive: false,
      },
    });
  }

  async putFile(name: string, path: string, data: Uint8Array): Promise<void> {
    this.sandbox(name).files.set(path, data);
  }

  async getFile(name: string, path: string, maxBytes: number): Promise<Uint8Array> {
    const data = this.sandbox(name).files.get(path);
    if (data === undefined) throw new Error(`${path} does not exist`);
    if (data.byteLength > maxBytes) throw new Error(`${path} is larger than ${maxBytes} bytes`);
    return data;
  }

  workspace(name: string): string {
    return this.sandbox(name).dir;
  }

  turnIdentity(name: string, _turnId: string): { pid: number; identity: string | null } | null {
    const sandbox = this.sandboxes.get(name);
    return sandbox === undefined ? null : { pid: 1000, identity: "fake:1000" };
  }

  async recover(name: string): Promise<{ result: string | null }> {
    if (!this.sandboxes.has(name)) return { result: null };
    this.sandboxes.delete(name);
    return { result: null };
  }

  async startTurn(
    name: string,
    _turnId: string,
    _command: HarnessCommand,
    _deadlineMs: number,
  ): Promise<void> {
    const sandbox = this.sandbox(name);
    sandbox.files.set(".patrol/turn.log", new TextEncoder().encode(`${this.output}\n`));
    sandbox.state = {
      state: "running",
      exit_code: null,
      timed_out: false,
      started: 1,
      ended: null,
      group_alive: true,
    };
  }

  async turnState(name: string, _turnId: string): Promise<TurnState> {
    const sandbox = this.sandboxes.get(name);
    return (
      sandbox?.state ?? {
        state: "missing",
        exit_code: null,
        timed_out: false,
        started: null,
        ended: null,
        group_alive: false,
      }
    );
  }

  async *follow(name: string, path: string, offset: number): AsyncIterable<Uint8Array> {
    const data = this.sandbox(name).files.get(path);
    if (data !== undefined && data.byteLength > offset) yield data.subarray(offset);
  }

  async stopTurn(name: string, _turnId: string): Promise<boolean> {
    const sandbox = this.sandbox(name);
    if (sandbox.state.state !== "running") return false;
    sandbox.state = {
      state: "exited",
      exit_code: 0,
      timed_out: false,
      started: sandbox.state.started,
      ended: 2,
      group_alive: false,
    };
    return true;
  }

  async destroy(name: string): Promise<void> {
    this.sandboxes.delete(name);
  }

  private sandbox(name: string): Sandbox {
    const found = this.sandboxes.get(name);
    if (found === undefined) throw new Error(`sandbox ${name} does not exist`);
    return found;
  }
}
