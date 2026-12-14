import {
  type AgentRuntime,
  type HarnessCommand,
  type RecoveredSandbox,
  RuntimeRefusal,
  type SandboxSpec,
  type TurnState,
} from "./port.ts";

const MESSAGE = "the runtime is disabled";

/**
 * Explicit off switch: every operation is a typed refusal, never a silent no-op, and the mode says so — a runtime that
 * refuses everything must not declare the trusted mode it never provides (PHASES, F1; issue #32).
 */
export class DisabledRuntime implements AgentRuntime {
  readonly mode = "disabled";

  private refuse(): never {
    throw new RuntimeRefusal(MESSAGE, "no-opt-in");
  }

  create(_spec: SandboxSpec): Promise<void> {
    return Promise.resolve().then(() => this.refuse());
  }
  putFile(_name: string, _path: string, _data: Uint8Array): Promise<void> {
    return Promise.resolve().then(() => this.refuse());
  }
  getFile(_name: string, _path: string, _maxBytes: number): Promise<Uint8Array> {
    return Promise.resolve().then(() => this.refuse());
  }
  workspace(_name: string): string {
    this.refuse();
  }
  turnIdentity(_name: string, _turnId: string): never {
    this.refuse();
  }
  recover(_name: string): Promise<RecoveredSandbox> {
    return Promise.resolve().then(() => this.refuse());
  }
  startTurn(
    _name: string,
    _turnId: string,
    _command: HarnessCommand,
    _deadlineMs: number,
  ): Promise<void> {
    return Promise.resolve().then(() => this.refuse());
  }
  turnState(_name: string, _turnId: string): Promise<TurnState> {
    return Promise.resolve().then(() => this.refuse());
  }
  follow(_name: string, _path: string, _offset: number): AsyncIterable<Uint8Array> {
    return {
      [Symbol.asyncIterator]() {
        return {
          next: () => Promise.reject(new RuntimeRefusal(MESSAGE, "no-opt-in")),
          return: () => Promise.resolve({ done: true as const, value: undefined }),
        };
      },
    };
  }
  stopTurn(_name: string, _turnId: string): Promise<boolean> {
    return Promise.resolve().then(() => this.refuse());
  }
  destroy(_name: string): Promise<void> {
    return Promise.resolve().then(() => this.refuse());
  }
}
