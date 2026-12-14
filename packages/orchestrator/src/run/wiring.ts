import { type Clock, type ProcessPort, RealProcessPort } from "@patrolworks/platform";
import type { HarnessAdapter } from "../harness/port.ts";
import { harnessFor } from "../harness/registry.ts";
import { loadPersonaBundle } from "../persona.ts";
import { type LoadedRubric, loadRubric } from "../rubric.ts";
import { DisabledRuntime } from "../runtime/disabled.ts";
import { LocalWorktree } from "../runtime/local-worktree.ts";
import type { AgentRuntime } from "../runtime/port.ts";

/** The values the composition root reads from the operator's environment; nothing else here reads it (A3). */
export type WiringEnv = {
  claudeBinary?: string | undefined;
  claudeTokenFile?: string | undefined;
};

export type RunWiring =
  | {
      kind: "ready";
      harness: HarnessAdapter;
      runtime: AgentRuntime;
      mode: AgentRuntime["mode"];
      rubric: LoadedRubric;
    }
  | { kind: "refused"; reason: string };

export type WiringInput = {
  home: string;
  repo: string;
  personaDir: string;
  /** The review rubric directory (`rubric.json` inside); verified before any mode is reported. */
  rubricDir: string;
  clock: Clock;
  env: WiringEnv;
  /** The parent of the worktrees; the F1 runtime creates it. */
  workRootDir: string;
  /** The process port the runtime spawns through; the composition root passes the real one. */
  process?: ProcessPort;
  stopBudgetMs?: number;
};

/**
 * Selects the runtime for a run (F1d-real, #59 point 3): `LocalWorktree` with the `claude` harness when the operator
 * named its binary and its token file, and `DisabledRuntime` otherwise, so `doctor` reports the truth either way. A
 * half-configured pair is a typed refusal, never a silent fallback to the off switch.
 */
export async function buildRunWiring(input: WiringInput): Promise<RunWiring> {
  // The rubric is refused before any turn (the A1a pattern): a digest mismatch or a malformed document is zero effect.
  const rubric = await loadRubric(input.rubricDir);
  if (rubric.kind !== "ok") return { kind: "refused", reason: `rubric ${rubric.kind}` };
  const binary = input.env.claudeBinary?.trim() ?? "";
  const tokenFile = input.env.claudeTokenFile?.trim() ?? "";
  if (binary === "" && tokenFile === "") {
    return {
      kind: "ready",
      harness: harnessFor("disabled", {}),
      runtime: new DisabledRuntime(),
      mode: "disabled",
      rubric: rubric.rubric,
    };
  }
  if (binary === "" || tokenFile === "")
    return {
      kind: "refused",
      reason: "the claude harness needs both its binary and its token file",
    };
  const loaded = await loadPersonaBundle(input.personaDir);
  if (loaded.kind !== "ok") return { kind: "refused", reason: `persona ${loaded.kind}` };
  // The bundle names its own entry role: the run loads agents[manifest.name], never a hardcoded path.
  const text = loaded.agents.get(loaded.name);
  if (text === undefined)
    return { kind: "refused", reason: `persona bundle has no agent for ${loaded.name}` };
  const harness = harnessFor("claude", {
    claude: {
      binary,
      tokenFile,
      persona: {
        name: loaded.name,
        text,
        digest: loaded.digest,
      },
      clock: input.clock,
    },
  });
  const runtime = new LocalWorktree({
    home: input.home,
    repo: input.repo,
    // The base and the harness are bound per turn by the loop; the runtime only needs a valid base to construct.
    baseSha: "",
    harness,
    clock: input.clock,
    process: input.process ?? new RealProcessPort(),
    rootDir: input.workRootDir,
    ...(input.stopBudgetMs === undefined ? {} : { stopBudgetMs: input.stopBudgetMs }),
  });
  return { kind: "ready", harness, runtime, mode: runtime.mode, rubric: rubric.rubric };
}
