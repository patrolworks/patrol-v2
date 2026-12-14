import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { verifyPersonaBundle } from "@patrolworks/orchestrator";
import { CASES } from "../support/ab/cases.ts";
import { CONTRACT_RULES, contractRefusal, missingContractRules } from "../support/ab/contract.ts";
import { type Arm, preflight } from "../support/ab/runner.ts";

const ROOT = join(import.meta.dir, "..", "..");
const BASELINE = join(ROOT, "test/support/ab/arms/a.md");
const CANDIDATE = join(ROOT, "content/personas/reviewer/agents/reviewer.md");

const arm = (label: string, text: string): Arm => ({ label, name: "reviewer", digest: "d", text });
const clean = CASES[0] as (typeof CASES)[number];

/** The preflight's other requirements, met, so the contract check is what decides. */
function preflightInput(arms: readonly Arm[]) {
  return {
    cases: [clean],
    arms,
    threshold: { margin: 2, runs: 2, tokenCap: 200_000 },
    prompts: [],
    inputsOf: () => ({
      brief: "b",
      spec: "s",
      plan: "p",
      patch: "x",
      "build-report": "r",
    }),
  };
}

test("both arms carry the same output contract, rule for rule (frente 3)", () => {
  const baseline = readFileSync(BASELINE, "utf8");
  const candidate = readFileSync(CANDIDATE, "utf8");
  expect(missingContractRules(baseline)).toEqual([]);
  expect(missingContractRules(candidate)).toEqual([]);
  // Symmetry: the blocks are identical, so the A/B compares the lessons and nothing else.
  const block = (text: string): string =>
    text.slice(text.indexOf("## Final validation before you end"));
  expect(block(baseline)).toBe(block(candidate));
  expect(CONTRACT_RULES).toHaveLength(6);
});

test("an arm without the whole contract is refused by the preflight, before any call (frente 3)", () => {
  const full = readFileSync(CANDIDATE, "utf8");
  for (const [index, rule] of CONTRACT_RULES.entries()) {
    const stripped = full.replace(rule, "removed");
    const refused = preflight(preflightInput([arm("A", full), arm("B", stripped)]));
    expect({ rule: index + 1, ok: refused.ok }).toEqual({ rule: index + 1, ok: false });
    if (!refused.ok)
      expect(refused.reason).toContain(`arm B is missing the output contract: rule ${index + 1}`);
  }
  expect(preflight(preflightInput([arm("A", full), arm("B", full)]))).toEqual({ ok: true });
});

test("the reviewer bundle verifies against the digest the contract change stamped (frente 3)", async () => {
  const verified = await verifyPersonaBundle(join(ROOT, "content/personas/reviewer"));
  expect(verified.kind).toBe("ok");
  if (verified.kind === "ok") expect(verified.digest).toBe(contractRefusalDigest());
});

/** The digest the bundle declares, read from the manifest it ships (a second source of truth would be the defect). */
function contractRefusalDigest(): string {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "content/personas/reviewer/plugin.json"), "utf8"),
  ) as { digest: string };
  return manifest.digest;
}

test("an arm with a contract in a different shape is not accepted by accident (frente 3)", () => {
  // The rules are text, so the check is about the words a reviewer reads; a paraphrase is a missing rule, which is the
  // conservative direction for a gate that decides whether to spend calls.
  const paraphrased = readFileSync(CANDIDATE, "utf8").replace(
    /`categories` carries exactly the rubric's category ids/,
    "categories must list the rubric's categories",
  );
  expect(contractRefusal("B", paraphrased)).toContain("rule 3");
});
