/**
 * F2 acceptance stub (A0, first PR of the phase): one named step per matrix line, every step red until
 * its increment lands. Each step names its demo command, the expected observable result, the negative
 * proof and the prerequisites. A step turns green only when its check returns observable result evidence
 * AND negative-proof evidence: a bare `ok: true` with empty evidence stays red, so a no-op can never
 * flip a line to green.
 *
 * The stub itself never runs in CI (`bun run check` only runs `test/`): the unit test
 * `test/apps/acceptance-f2.test.ts` asserts the red contract instead.
 *
 * Usage: bun scripts/acceptance-f2.ts [--step ID]
 * Exit: 0 when every (selected) step is green, 1 when any step is red, 2 on invalid arguments.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadPersonaBundle } from "@patrolworks/orchestrator";

export type StepVerdict = {
  ok: boolean;
  /** What the demo run observably produced; empty until the increment implements the check. */
  observed: string;
  /** What the negative fixture observably produced; empty until the increment implements the check. */
  negative: string;
  /** One line: the current color and why, naming the missing piece. */
  reason: string;
};

export type F2Step = {
  id: string;
  title: string;
  demo: string;
  expected: string;
  negativeProof: string;
  prerequisites: string;
  check: () => Promise<StepVerdict>;
};

const red = (reason: string): Promise<StepVerdict> =>
  Promise.resolve({ ok: false, observed: "", negative: "", reason });

export const F2_STEPS: readonly F2Step[] = [
  {
    id: "A1a",
    title: "plugin loader and validator (richer plugin.json)",
    demo: "bun scripts/acceptance-f2.ts --step A1a",
    expected:
      "`patrol run` refuses an invalid bundle in personaDir before the turn: no worktree, no row, no evidence (zero effect)",
    negativeProof:
      "near-miss: digest ok but an unknown key, or an agent path outside the bundle — must also refuse",
    prerequisites: "A0",
    check: async () => {
      const root = join(import.meta.dir, "..", "test", "support", "persona-a1a");
      const fail = (reason: string): StepVerdict => ({
        ok: false,
        observed: "",
        negative: "",
        reason,
      });
      // The observable result: the valid fixture loads and its computed digest is the declared one.
      const valid = await loadPersonaBundle(join(root, "valid"));
      if (valid.kind !== "ok") return fail(`red: the valid fixture did not load (${valid.kind})`);
      const declared = (
        JSON.parse(readFileSync(join(root, "valid", "plugin.json"), "utf8")) as {
          digest?: unknown;
        }
      ).digest;
      if (valid.digest !== declared)
        return fail("red: the valid fixture loaded but the digest is not the declared one");
      // The negative proof: an unknown key is refused, even with a correct digest (near-miss).
      const invalid = await loadPersonaBundle(join(root, "invalid-unknown-key"));
      const nearMiss = await loadPersonaBundle(join(root, "near-miss"));
      if (invalid.kind !== "invalid-bundle" || nearMiss.kind !== "invalid-bundle")
        return fail(
          `red: refusal failed (unknown-key ${invalid.kind}, near-miss ${nearMiss.kind})`,
        );
      return {
        ok: true,
        observed: `valid fixture loads pinned (${valid.digest.slice(0, 12)}…)`,
        negative: "unknown-key and digest-ok near-miss both invalid-bundle",
        reason: "green: the loader accepts the richer plugin.json and refuses invalid content",
      };
    },
  },
  {
    id: "A1b",
    title: "persona content (v0 reviewer + omni set, digests)",
    demo: "bun scripts/acceptance-f2.ts --step A1b",
    expected: "every bundle digest equals computePersonaDigest (sorted paths, LF, digest excluded)",
    negativeProof: "flip one byte of a bundle: the digest check must fail",
    prerequisites: "A0",
    check: () => red("red: only the developer bundle exists (A1b not implemented)"),
  },
  {
    id: "A5",
    title: "personas (reviewer, implementer, spec, plan) with digests + A/B",
    demo: "bun scripts/acceptance-f2.ts --step A5",
    expected:
      "4 personas digest-pinned; B beats A on the pre-registered held-out with FP/refusals not above A (3 runs per cell)",
    negativeProof:
      "B ahead on recall but above A on FP/refusals fails; clean-control findings fail",
    prerequisites:
      "A1a, A1b (loader+content; spec/plan drafted in proposals/personas-spec-plan.md), A2 for the classes; a real rubric (apps/patrol/src/main.ts:67 is a placeholder); the A1a agents map",
    check: () => red("red: no personas and no A/B harness exist (A5 not implemented)"),
  },
  {
    id: "A2",
    title: "problems + not_delivered on repeat",
    demo: "bun scripts/acceptance-f2.ts --step A2",
    expected: "first occurrence recorded; a distinct repeat is marked not_delivered",
    negativeProof: "replay the repeat: it must add no occurrence, or the step fails",
    prerequisites: "A0",
    check: () => red("red: no problems contract exists in kernel-schemas.ts (A2 not implemented)"),
  },
  {
    id: "A3",
    title: "improvement card stub in the queue",
    demo: "bun scripts/acceptance-f2.ts --step A3",
    expected: "the repeat produces exactly one stub card",
    negativeProof: "deliver twice: two cards fail the step (duplicate-delivery proof)",
    prerequisites: "A2 (the second occurrence triggers the card)",
    check: () => red("red: no card queue exists (A3 not implemented)"),
  },
  {
    id: "A4a",
    title: "extension manifest: parse, negotiate, check (no runtime)",
    demo: "bun scripts/acceptance-f2.ts --step A4a",
    expected:
      "negotiation table holds: 0/1/multiple providers, explicit choice, wrong major, invalid kind",
    negativeProof: "two providers with no explicit choice must refuse, never select silently",
    prerequisites: "A0 and the #56 decision (ADR 0005 supersedes)",
    check: () => red("red: no manifest schema or negotiator exists (A4a not implemented)"),
  },
  {
    id: "A4b",
    title: "local OCI reference: install, health, run, remove with zero pull",
    demo: "bun scripts/acceptance-f2.ts --step A4b",
    expected:
      "digest-pinned install, private 0600 endpoint file, health proof, zero residue after remove",
    negativeProof: "a pull attempt or any residue after remove fails the step",
    prerequisites: "approach gate and A4a",
    check: () => red("red: no local OCI layout or install path exists (A4b not implemented)"),
  },
  {
    id: "A6",
    title: "F1 debt (#74, #60, #48, #46, #42, #41)",
    demo: "bun scripts/acceptance-f2.ts --step A6",
    expected: "one test per debt item, all green",
    negativeProof: "revert any single fix: its test must go red",
    prerequisites: "none (filler, anytime)",
    check: () => red("red: the F1 debt fixes are not in (A6 not implemented)"),
  },
  {
    id: "C1",
    title: "carry-over #65: api-token temp unlink + failed-cleanup surface (issue #46)",
    demo: "bun scripts/acceptance-f2.ts --step C1",
    expected:
      "a failed temp write unlinks the temp (never a foreign EEXIST); a failed cleanup is a typed failure",
    negativeProof: "fail the write (RLIMIT_FSIZE=0): a temp left behind fails the step",
    prerequisites: "A0 (fix lands in its own PR, branch fix/api-token-temp-cleanup)",
    check: () => red("red: #65 is not merged (carry-over, fix in its own PR)"),
  },
  {
    id: "C2",
    title: "carry-over maxRepairs: the configured limit reaches runCard (issue #74)",
    demo: "bun scripts/acceptance-f2.ts --step C2",
    expected: "`patrol run` with maxRepairs: 0 from the config performs 0 repair turns",
    negativeProof:
      "near-miss 2 -> 2: a third repair turn fails the step (today even 0 passes: the value is dropped at apps/patrol/src/cli.ts:317)",
    prerequisites:
      "A0 (fix lands in its own PR; rule typed at apps/patrol/src/cli.ts:242, dropped at :315-318)",
    check: () => red("red: maxRepairs never reaches runCard (carry-over, fix in its own PR)"),
  },
  {
    id: "C3",
    title: "carry-over state.db vs patrol.db: board inspects run state",
    demo: "bun scripts/acceptance-f2.ts --step C3",
    expected:
      "with PATROL_DB unset, `patrol board` shows what `patrol run` wrote (one store, not two paths)",
    negativeProof:
      "board empty while the run wrote state fails the step (apps/patrol/src/main.ts:84 masks an unset PATROL_DB)",
    prerequisites: "A0 (fix lands in its own PR; apps/patrol/src/main.ts:65 vs :84)",
    check: () => red("red: run and serve use different stores (carry-over, fix in its own PR)"),
  },
];

export type StepResult = { id: string; green: boolean; reason: string };

export async function runF2Acceptance(steps: readonly F2Step[] = F2_STEPS): Promise<{
  ok: boolean;
  results: StepResult[];
}> {
  const results: StepResult[] = [];
  for (const step of steps) {
    const verdict = await step.check();
    // A green verdict without both evidences is a no-op claiming success: keep it red.
    const green = verdict.ok && verdict.observed !== "" && verdict.negative !== "";
    const reason =
      verdict.ok && !green
        ? "red: green claimed without result and negative-proof evidence"
        : verdict.reason;
    results.push({ id: step.id, green, reason });
  }
  return { ok: results.every((result) => result.green), results };
}

const KNOWN = new Set(F2_STEPS.map((step) => step.id));

function usage(): never {
  process.stderr.write("usage: acceptance-f2 [--step ID]\n");
  process.exit(2);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  let only: string | null = null;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === "--step" && args[i + 1] !== undefined && KNOWN.has(args[i + 1] as string)) {
      only = args[++i] as string;
    } else {
      usage();
    }
  }

  const selected = only === null ? F2_STEPS : F2_STEPS.filter((step) => step.id === only);
  const report = await runF2Acceptance(selected);
  for (const result of report.results) {
    process.stdout.write(`step ${result.id} ${result.green ? "green" : "red"}: ${result.reason}\n`);
  }
  process.stdout.write(`verdict ${report.ok ? "pass" : "fail"}\n`);
  process.exit(report.ok ? 0 : 1);
}
