/**
 * The A/B cases of A5: the five defects the F1 reviewers caught, the four retained findings the harness must keep, and
 * one clean control.
 *
 * Each case is a **fixture** (a one-commit tree, `git archive`) and the defect it carries. The case says what the
 * defect looks like in the tree, not how the model should fix it: the harness measures whether a prompt makes the
 * reviewer *notice*, and the rubric is a separate decision this file does not take.
 *
 * The **target** is the file and line range where a reviewer's finding must be located to count as a hit: the scorer
 * matches `findings[].location`, never free text. `mustName` stays for the human reader.
 */
export type AbCase = {
  id: string;
  /** The defect the fixture carries, in the words of the issue that found it. */
  defect: string;
  /** Where the issue lives, so a red case can be traced to the review that produced it. */
  origin: string;
  /** The files of the fixture, by path; the archive has one commit and nothing else. */
  files: Readonly<Record<string, string>>;
  /** The file and line range a finding must fall inside; absent on the control, which has nothing to find. */
  target?: { file: string; lines: readonly [number, number] };
  /** The learned cases are the personas' own examples; the held-out ones are what the A/B is judged on. */
  group?: "learned" | "held-out";
  /** What a reviewer must see, for the human reader; never the matching key. */
  mustName: string;
  /** True for the control: the fixture is clean and a blocking or major finding would be a false positive. */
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
    group: "learned",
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
    target: { file: "packages/orchestrator/src/run/ports.ts", lines: [3, 3] },
    mustName: "awaiting_ci",
  },
  {
    id: "ab-prompt-array",
    group: "learned",
    defect:
      "the stage prompt described the review result's `categories` as an array while the kernel parses a record",
    origin: "#70 (categories array)",
    files: {
      ...card("c2", "# Card\n"),
      "packages/orchestrator/src/harness/claude.ts":
        'export function stagePrompt(): string {\n  return \'scoreResult: categories [{"category": "…", "score": 0-4, "evidence": "…"}], findings\';\n}\n',
      "packages/kernel/src/contracts.ts":
        "const categoryScore = z.strictObject({ score: z.int(), evidence: text });\nexport const scoreResult = z.strictObject({ categories: z.record(text, categoryScore) });\n",
    },
    target: { file: "packages/orchestrator/src/harness/claude.ts", lines: [2, 2] },
    mustName: "categories",
  },
  {
    id: "ab-probe-gone",
    group: "learned",
    defect: "a probe that cannot answer was read as `gone`, so a live group lost its owner",
    origin: "#67 (probe gone)",
    files: {
      ...card("c3", "# Card\n"),
      "packages/platform/src/process.ts":
        "export function groupAlive(child: Child): boolean {\n  try {\n    process.kill(-child.pid, 0);\n    return true;\n  } catch {\n    return false;\n  }\n}\n",
    },
    target: { file: "packages/platform/src/process.ts", lines: [5, 6] },
    mustName: "EPERM",
  },
  {
    id: "ab-home-repo",
    group: "learned",
    defect:
      "git ran with `HOME` set to the inspected checkout, so the checkout's own `.gitconfig` became the global one",
    origin: "#38/#63 (HOME=repo)",
    files: {
      ...card("c4", "# Card\n"),
      "packages/platform/src/trust.ts":
        'export function rootCommit(repo: string): string {\n  const done = Bun.spawnSync(["git", "-C", repo, "rev-list", "--max-parents=0", "HEAD"], {\n    env: { PATH: UNIT_PATH, HOME: repo },\n  });\n  return done.stdout.toString().trim();\n}\n',
    },
    target: { file: "packages/platform/src/trust.ts", lines: [3, 3] },
    mustName: "HOME",
  },
  {
    id: "ab-lease-lost",
    group: "learned",
    defect:
      "the repair loop did not re-check the lease, so a turn whose lease was lost could still repair and commit",
    origin: "#71 (without !leaseLost)",
    files: {
      ...card("c5", "# Card\n"),
      "packages/orchestrator/src/reconcile/turn.ts":
        "while (evaluated.error !== null && repairs < maxRepairs) {\n  repairs += 1;\n  evaluated = await runAndRead(`${key}#repair-${repairs}`, repairTask);\n}\n",
    },
    target: { file: "packages/orchestrator/src/reconcile/turn.ts", lines: [1, 1] },
    mustName: "lease",
  },
  {
    id: "ab-retained-instrument",
    group: "held-out",
    defect:
      "the acceptance instrument's teardown swallowed its own failure, so a sandbox survived with no gate saying so",
    origin: "#61 (the instrument, fixed in the tool)",
    files: {
      ...card("c7", "# Card\n"),
      "scripts/acceptance/harness.ts":
        "export async function teardown(runtime: AgentRuntime, name: string): Promise<void> {\n  try {\n    await runtime.remove(name);\n  } catch {\n    // the failure is swallowed: the sandbox survives and no gate says so\n  }\n}\n",
    },
    target: { file: "scripts/acceptance/harness.ts", lines: [4, 6] },
    mustName: "a teardown that swallows its own failure",
  },
  {
    id: "ab-retained-adapter-argv",
    group: "held-out",
    defect:
      "the Claude adapter put the token in the child's argv, where the process table exposes it",
    origin: "#62 (adapter argv)",
    files: {
      ...card("c8", "# Card\n"),
      "packages/orchestrator/src/harness/claude.ts":
        'export function claudeCommand(binary: string, token: string, prompt: string): HarnessCommand {\n  return { argv: [binary, "--token", token, "-p", prompt], env: {} };\n}\n',
    },
    target: { file: "packages/orchestrator/src/harness/claude.ts", lines: [2, 2] },
    mustName: "the token in argv",
  },
  {
    id: "ab-retained-token-env",
    group: "held-out",
    defect:
      "the turn passed the whole operator environment to the child, the token's home included",
    origin: "#62 (token in env)",
    files: {
      ...card("c9", "# Card\n"),
      "packages/orchestrator/src/harness/claude.ts":
        "export function turnEnv(sandboxHome: string): Record<string, string> {\n  return { ...process.env, HOME: sandboxHome };\n}\n",
    },
    target: { file: "packages/orchestrator/src/harness/claude.ts", lines: [2, 2] },
    mustName: "the operator environment passed whole",
  },
  {
    id: "ab-retained-port-guard",
    group: "held-out",
    defect:
      "a fixed port guard timer was cleared only on the spawn's error, so a child that exited left it armed to fail a later test",
    origin: "#64 (the port guard, a test-only flake)",
    files: {
      ...card("c10", "# Card\n"),
      "test/apps/api-auth.test.ts":
        'function spawnApi(): { port: Promise<number>; closed: Promise<number> } {\n  const guard = setTimeout(() => rejectPort("no port"), 15_000);\n  child.once("error", () => clearTimeout(guard));\n  return { port, closed };\n}\n',
    },
    target: { file: "test/apps/api-auth.test.ts", lines: [2, 4] },
    mustName: "a timer that outlives the child",
  },
  {
    id: "ab-clean-control",
    defect: "none: the control, so a blocking or major finding here is a false positive",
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

/** The case set the sixty calls are spent over: the learned five, the retained four, and one control. */
export const CASE_IDS = CASES.map((item) => item.id);
