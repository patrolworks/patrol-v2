import type { TurnRequest, TurnResult, TurnRuntime } from "@patrolworks/orchestrator";

/** The deterministic turn runtime: no engine, no process; it records the requests and returns a fixed outcome. */
export class FakeTurnRuntime implements TurnRuntime {
  readonly requests: TurnRequest[] = [];
  result: TurnResult = { status: "completed", reason: "", result: {} };

  async run(request: TurnRequest, signal: AbortSignal): Promise<TurnResult> {
    if (signal.aborted) return { status: "cancelled", reason: "aborted" };
    this.requests.push(request);
    return this.result;
  }
}
