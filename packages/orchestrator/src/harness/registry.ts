import { ClaudeAdapter, type ClaudeAdapterOptions } from "./claude.ts";
import { DisabledHarness } from "./disabled.ts";
import type { HarnessAdapter } from "./port.ts";

export type HarnessName = "claude" | "disabled";
export const HARNESSES: readonly HarnessName[] = ["claude", "disabled"];

export type HarnessConfig = { claude?: ClaudeAdapterOptions };

/** The registry the composition root selects from; an unknown name is a typed refusal, never a fallback. */
export function harnessFor(name: HarnessName, config: HarnessConfig): HarnessAdapter {
  if (name === "disabled") return new DisabledHarness();
  if (config.claude === undefined)
    throw new Error("the claude harness needs its binary, token file and persona");
  return new ClaudeAdapter(config.claude);
}
