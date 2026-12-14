import { type HarnessAdapter, type HarnessCommand, HarnessRefusal } from "./port.ts";

/** Explicit off switch: a disabled harness refuses before any spawn, never a silent command. */
export class DisabledHarness implements HarnessAdapter {
  readonly name = "disabled";

  async command(): Promise<HarnessCommand> {
    throw new HarnessRefusal("the harness is disabled", "binary");
  }

  async version(): Promise<string> {
    return "disabled";
  }
}
