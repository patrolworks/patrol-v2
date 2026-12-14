import {
  buildRunEvidence,
  type Clock,
  type EvidenceGate,
  type RunEvidence,
  writeRunEvidence,
} from "@patrolworks/platform";
import { readLocalForgeRef } from "../forge.ts";
import type { HarnessAdapter } from "../harness/port.ts";
import { verifyPersonaBundle } from "../persona.ts";
import { loopContext } from "../reconcile/context.ts";
import { ReconcileLoop } from "../reconcile/loop.ts";
import type { AgentRuntime } from "../runtime/port.ts";
import { openStore } from "../store/db.ts";
import { cardRow, insertCard, setCardBrief } from "../store/rows.ts";
import { LocalForgePort, NotRunCi } from "./ports.ts";
import { runPreChecks } from "./prechecks.ts";

export type RunCardInput = {
  card: { id: string; title: string; brief: string; baseSha: string };
  home: string;
  repo: string;
  storePath: string;
  forgeDir: string;
  evidencePath: string;
  /** The persona bundle directory the turn's profile digest comes from. */
  personaDir: string;
  harness: HarnessAdapter;
  runtime: AgentRuntime;
  clock: Clock;
  rubric: { categories: readonly string[]; sha256: string; document?: unknown };
  rules?: Parameters<typeof loopContext>[0]["rules"];
  owner?: string;
  deadlineMs?: number;
};

export type RunCardReport = {
  ok: boolean;
  state: string;
  headSha: string | null;
  gates: EvidenceGate[];
  evidence: RunEvidence | null;
  refusal: string | null;
};

/**
 * Drives one card through the F1 loop and records the run (F1d-real, #59 point 3-5). The only destinations are the
 * local forge and the evidence file: the pre-checks refuse a repository with a remote, and the CI port refuses to
 * answer, so the evidence says `ci: not-run` rather than a green nobody observed.
 *
 * Every gate is the product's own observation: the persona bundle verifies, the card settled at `awaiting_ci` with a
 * head, the forge carries that head, and the artifact validated closed before it was written.
 */
export async function runCard(input: RunCardInput): Promise<RunCardReport> {
  const startedAtMs = input.clock.now();
  const gates: EvidenceGate[] = [];
  const refuse = (reason: string): RunCardReport => ({
    ok: false,
    state: "refused",
    headSha: null,
    gates,
    evidence: null,
    refusal: reason,
  });

  const precheck = await runPreChecks({ home: input.home, repo: input.repo });
  if (!precheck.ok) return refuse(`${precheck.code}: ${precheck.reason}`);

  const persona = await verifyPersonaBundle(input.personaDir);
  if (persona.kind !== "ok") return refuse(`persona ${persona.kind}`);
  gates.push({ name: "persona-digest", verdict: "pass" });

  const store = openStore(input.storePath, { nowMs: input.clock.now() });
  let state = "missing";
  let headSha: string | null = null;
  try {
    store.tx(() =>
      insertCard(store.q, {
        id: input.card.id,
        repo: precheck.repo,
        title: input.card.title,
        brief: input.card.brief,
        base_sha: input.card.baseSha,
        state: "dispatch",
        stage: "spec",
        created_at_ms: input.clock.now(),
      }),
    );
    store.tx(() => setCardBrief(store.q, input.card.id, input.card.brief, input.card.baseSha));
    const existing = cardRow(store.q, input.card.id);
    if (existing === null) return refuse("no-card: the card could not be created");

    const context = loopContext({
      store,
      runtime: input.runtime,
      harness: input.harness,
      forge: new LocalForgePort(input.forgeDir, precheck.repo),
      ci: new NotRunCi(),
      clock: input.clock,
      rules: input.rules ?? { handoff: "automatic", max_review_attempts: 2 },
      repo: precheck.repo,
      profile: { name: persona.name, sha256: persona.digest.slice("sha256:".length) },
      rubric: input.rubric,
      home: input.home,
      owner: input.owner ?? `run-${input.card.id}`,
      ...(input.deadlineMs === undefined ? {} : { deadlineMs: input.deadlineMs }),
    });
    await new ReconcileLoop(context).runUntilIdle();
    const settled = cardRow(store.q, input.card.id);
    state = settled?.state ?? "missing";
    if (settled !== null && settled.state === "awaiting_ci") {
      const ref = await readLocalForgeRef(input.forgeDir, `patrol/${input.card.id}/build`);
      if (ref.kind === "present") headSha = ref.sha;
    }
  } finally {
    store.close();
  }

  gates.push({ name: "turn-complete", verdict: headSha === null ? "fail" : "pass" });
  gates.push({ name: "forge-publish", verdict: headSha === null ? "fail" : "pass" });
  gates.push({ name: "ci", verdict: "not-run" });

  if (headSha === null)
    return {
      ok: false,
      state,
      headSha,
      gates,
      evidence: null,
      refusal: `the card settled at ${state}`,
    };

  const harnessVersion = await input.harness.version();
  // The artifact carries its own verdict, as the acceptance instrument's does: the run reports the list it wrote.
  const built = buildRunEvidence({
    cardId: input.card.id,
    baseSha: input.card.baseSha,
    headSha,
    gates: [...gates, { name: "evidence-valid", verdict: "pass" }],
    harnessName: input.harness.name,
    harnessVersion,
    personaName: persona.name,
    personaDigest: persona.digest,
    startedAtMs,
    finishedAtMs: input.clock.now(),
  });
  if (built.kind !== "ok") {
    gates.push({ name: "evidence-valid", verdict: "fail" });
    return { ok: false, state, headSha, gates, evidence: null, refusal: built.errors.join("; ") };
  }
  const written = writeRunEvidence(input.evidencePath, built.evidence);
  gates.push({ name: "evidence-valid", verdict: written.kind === "ok" ? "pass" : "fail" });
  return {
    ok: written.kind === "ok",
    state,
    headSha,
    gates,
    evidence: written.kind === "ok" ? built.evidence : null,
    refusal: written.kind === "ok" ? null : written.kind,
  };
}
