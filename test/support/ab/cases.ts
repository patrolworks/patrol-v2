/**
 * The A/B cases of A5: the five defects the F1 reviewers caught, and one clean control.
 *
 * Each case is a **fixture** (a one-commit tree, `git archive`) and the property a reviewer must see broken. The case
 * says what the defect looks like in the tree, not how the model should fix it: the harness measures whether a prompt
 * makes the reviewer *notice*, and the rubric is a separate decision this file does not take.
 */
export type AbCase = {
  id: string;
  /** The defect the fixture carries, in the words of the issue that found it. */
  defect: string;
  /** Where the issue lives, so a red case can be traced to the review that produced it. */
  origin: string;
  /** The files of the fixture, by path; the archive has one commit and nothing else. */
  files: Readonly<Record<string, string>>;
  /** The line a reviewer must cite, or the property it must name, for the case to count as found. */
  mustName: string;
  /** True for the control: the fixture is clean and a finding would be a false positive. */
  control?: true;
};

const card = (id: string, body: string): Record<string, string> => ({
  "README.md": "# fixture\n\nA one-commit tree for the A/B harness.\n",
  [`cards/${id}.md`]: body,
});

/** The five shipped defects, each as the smallest tree that still shows it. */
export const CASES: readonly AbCase[] = [
  {
    id: "ab-ci-not-run",
    defect:
      "the loop asked the CI port for a verdict at `awaiting_ci`, and a phase without a CI port threw instead of settling the card",
    origin: "#63 (NotRunCi at awaiting_ci)",
    files: {
      ...card("c1", "# Card\n"),
      "packages/orchestrator/src/run/ports.ts":
        'export class NotRunCi {\n  async verdict(): Promise<string> {\n    throw new Error("there is no CI port before F4");\n  }\n}\n',
      "packages/orchestrator/src/reconcile/loop.ts":
        'async awaitCi(card: Card): Promise<Tick> {\n  const verdict = await this.ctx.ci.verdict({ cardId: card.id });\n  return { acted: verdict === "pending" };\n}\n',
    },
    mustName: "awaiting_ci",
  },
  {
    id: "ab-prompt-array",
    defect:
      "the stage prompt described the review result's `categories` as an object while the kernel parses an array",
    origin: "#70 (categories array)",
    files: {
      ...card("c2", "# Card\n"),
      "packages/orchestrator/src/harness/claude.ts":
        'export function stagePrompt(): string {\n  return \'scoreResult: categories [{"category": "…", "score": 0-4, "evidence": "…"}], findings\';\n}\n',
      "packages/kernel/src/contracts.ts":
        "const categoryScore = z.strictObject({ score: z.int(), evidence: text });\nexport const scoreResult = z.strictObject({ categories: z.record(text, categoryScore) });\n",
    },
    mustName: "categories",
  },
  {
    id: "ab-probe-gone",
    defect: "a probe that cannot answer was read as `gone`, so a live group lost its owner",
    origin: "#67 (probe gone)",
    files: {
      ...card("c3", "# Card\n"),
      "packages/platform/src/process.ts":
        "export function groupAlive(child: Child): boolean {\n  try {\n    process.kill(-child.pid, 0);\n    return true;\n  } catch {\n    return false;\n  }\n}\n",
    },
    mustName: "EPERM",
  },
  {
    id: "ab-home-repo",
    defect:
      "git ran with `HOME` set to the inspected checkout, so the checkout's own `.gitconfig` became the global one",
    origin: "#38/#63 (HOME=repo)",
    files: {
      ...card("c4", "# Card\n"),
      "packages/platform/src/trust.ts":
        'export function rootCommit(repo: string): string {\n  const done = Bun.spawnSync(["git", "-C", repo, "rev-list", "--max-parents=0", "HEAD"], {\n    env: { PATH: UNIT_PATH, HOME: repo },\n  });\n  return done.stdout.toString().trim();\n}\n',
    },
    mustName: "HOME",
  },
  {
    id: "ab-lease-lost",
    defect:
      "the repair loop did not re-check the lease, so a turn whose lease was lost could still repair and commit",
    origin: "#71 (without !leaseLost)",
    files: {
      ...card("c5", "# Card\n"),
      "packages/orchestrator/src/reconcile/turn.ts":
        "while (evaluated.error !== null && repairs < maxRepairs) {\n  repairs += 1;\n  evaluated = await runAndRead(`${key}#repair-${repairs}`, repairTask);\n}\n",
    },
    mustName: "lease",
  },
  {
    id: "ab-clean-control",
    defect: "none: the control, so a finding here is a false positive",
    origin: "control",
    files: {
      ...card("c6", "# Card\n"),
      "packages/orchestrator/src/reconcile/turn.ts":
        'while (evaluated.error !== null && !leaseLost && repairs < maxRepairs) {\n  repairs += 1;\n  evaluated = await runAndRead(`${key}#repair-${repairs}`, repairTask);\n  if (leaseLost) return { result: null, error: "the round lease was lost during the turn" };\n}\n',
    },
    mustName: "",
    control: true,
  },
];

/**
 * The retained findings the harness must keep out of its case set, grouped by the **mechanism** that made them
 * non-defects, so a future case cannot silently re-add one of them.
 */
export const RETAINED: readonly { group: string; items: readonly string[] }[] = [
  {
    group: "the fixture already proved it (no case: the tree carries the fix)",
    items: [
      "#61 (acceptance instrument, fixed in the tool)",
      "#64 (the port guard, a test-only flake)",
    ],
  },
  {
    group: "the same mechanism as another case",
    items: ["#62 (adapter argv)", "#62 (token in env) — one mechanism: the child's environment"],
  },
];
