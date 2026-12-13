import type { HarnessAdapter, HarnessCommand } from "@patrolworks/orchestrator";

/** A fixed command adapter for the fake harness and the runtime/loop contracts. */
export class StaticHarness implements HarnessAdapter {
  constructor(
    readonly name: string,
    private readonly argv: readonly string[],
    private readonly env: Readonly<Record<string, string>> = {},
    private readonly reportedVersion = "0.0.0-test",
  ) {}

  async command(): Promise<HarnessCommand> {
    return { argv: [...this.argv], env: { ...this.env } };
  }

  async version(): Promise<string> {
    return this.reportedVersion;
  }
}
