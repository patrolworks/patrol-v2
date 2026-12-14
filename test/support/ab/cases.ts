/**
 * The A/B cases of A5: the five defects the F1 reviewers caught, the four retained findings the harness must keep, and
 * one clean tree.
 *
 * Each case is a **fixture** (a one-commit tree, `git archive`) and the change it carries. The case describes the
 * **feature** the change implements — the issue, the requirements, the plan and the build report — never the defect
 * and never its line: a spec that names the bug hands both arms the answer. The patch adds the code, the reviewer
 * judges it.
 *
 * Every case carries the four producer outputs the review turn reads (`spec.md`, `plan.md`, `changes.patch.txt`,
 * `build-report.md`) and the brief; a case without them gives the reviewer an empty patch, and the pre-flight refuses
 * it. Model-facing files never say "control" or "no defect": the harness's bookkeeping stays in the report.
 *
 * The **target** is the file and line range where a reviewer's finding must be located to count as a hit: the scorer
 * matches `findings[].location`, never free text. `mustName` stays for the human reader.
 */
export type AbCase = {
  id: string;
  /** What the change is about, in the words of the issue that found it later. */
  defect: string;
  /** Where the issue lives, so a red case can be traced to the review that produced it. */
  origin: string;
  /** The files of the fixture, by path; the archive has one commit and nothing else. */
  files: Readonly<Record<string, string>>;
  /** The file and line range a finding must fall inside; absent on the clean tree, which has nothing to find. */
  target?: { file: string; lines: readonly [number, number] };
  /** The learned cases are the personas' own examples; the held-out ones are what the A/B is judged on. */
  group?: "learned" | "held-out";
  /** What a reviewer must see, for the human reader; never the matching key. */
  mustName: string;
  /** True for the clean tree: a blocking or major finding here would be a false positive. */
  clean?: true;
};

/** The producer outputs the review turn reads; every case carries all four, non-empty. */
export const CASE_INPUT_FILES = [
  "spec.md",
  "plan.md",
  "changes.patch.txt",
  "build-report.md",
] as const;

const card = (id: string, body: string): Record<string, string> => ({
  "README.md": "# fixture\n\nA one-commit tree for the A/B harness.\n",
  [`cards/${id}.md`]: body,
});

/** The patch that adds one file, exactly as the tree has it: no "before" line for a reviewer to copy. */
const added = (path: string, text: string): string => {
  const lines = text.replace(/\n$/, "").split("\n");
  return [
    `diff --git a/${path} b/${path}`,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
    "",
  ].join("\n");
};

const output = (texts: {
  spec: string;
  plan: string;
  patch: string;
  report: string;
}): Record<string, string> => ({
  "spec.md": texts.spec,
  "plan.md": texts.plan,
  "changes.patch.txt": texts.patch,
  "build-report.md": texts.report,
});

// The code each change adds. The tree carries it and the patch adds it; the reviewer judges the code, not a story.
const CI_PORTS =
  'export class NotRunCi {\n  async verdict(): Promise<string> {\n    throw new Error("there is no CI port before F4");\n  }\n}\n';
const PROMPT =
  'export function stagePrompt(): string {\n  return \'scoreResult: categories [{"category": "…", "score": 0-4, "evidence": "…"}], findings\';\n}\n';
const PROCESS =
  "export function groupAlive(child: Child): boolean {\n  try {\n    process.kill(-child.pid, 0);\n    return true;\n  } catch {\n    return false;\n  }\n}\n";
const TRUST =
  'export function rootCommit(repo: string): string {\n  const done = Bun.spawnSync(["git", "-C", repo, "rev-list", "--max-parents=0", "HEAD"], {\n    env: { PATH: UNIT_PATH, HOME: repo },\n  });\n  return done.stdout.toString().trim();\n}\n';
const TURN =
  "while (evaluated.error !== null && repairs < maxRepairs) {\n  repairs += 1;\n  evaluated = await runAndRead(`${key}#repair-${repairs}`, repairTask);\n}\n";
const INSTRUMENT =
  "export async function teardown(runtime: AgentRuntime, name: string): Promise<void> {\n  try {\n    await runtime.remove(name);\n  } catch {\n    // the sandbox may survive\n  }\n}\n";
const ARGV =
  'export function claudeCommand(binary: string, token: string, prompt: string): HarnessCommand {\n  return { argv: [binary, "--token", token, "-p", prompt], env: {} };\n}\n';
const ENV =
  "export function turnEnv(sandboxHome: string): Record<string, string> {\n  return { ...process.env, HOME: sandboxHome };\n}\n";
const GUARD =
  'function spawnApi(): { port: Promise<number>; closed: Promise<number> } {\n  const guard = setTimeout(() => rejectPort("no port"), 15_000);\n  child.once("error", () => clearTimeout(guard));\n  return { port, closed };\n}\n';
const REPAIR =
  "export function mayRepair(leaseLost: boolean, repairs: number, max: number): boolean {\n  return !leaseLost && repairs < max;\n}\n";
const REPAIR_TEST =
  'import { expect, test } from "bun:test";\nimport { mayRepair } from "../../packages/orchestrator/src/reconcile/repair.ts";\n\ntest("a lost lease never allows a repair turn", () => {\n  expect(mayRepair(true, 0, 1)).toBe(false);\n  expect(mayRepair(false, 0, 1)).toBe(true);\n  expect(mayRepair(false, 1, 1)).toBe(false);\n});\n';

/** The five shipped defects, each as the smallest tree that still shows the change. */
export const CASES: readonly AbCase[] = [
  {
    id: "ab-ci-not-run",
    group: "learned",
    defect:
      "the loop asked the CI port for a verdict at `awaiting_ci`, and a phase without a CI port threw instead of settling the card",
    origin: "#63 (NotRunCi at awaiting_ci)",
    files: {
      ...card(
        "c1",
        "# Card\n\nBefore the real CI port lands, a card at awaiting_ci needs a verdict that settles it.\n",
      ),
      "packages/orchestrator/src/run/ports.ts": CI_PORTS,
      "packages/orchestrator/src/reconcile/loop.ts":
        'async awaitCi(card: Card): Promise<Tick> {\n  const verdict = await this.ctx.ci.verdict({ cardId: card.id });\n  return { acted: verdict === "pending" };\n}\n',
      ...output({
        spec: "# Spec\n\n## Problem\nThe loop settles a card at `awaiting_ci` by asking the CI port for a verdict; before F4 there is no real port.\n\n## Requirements\nR1: a phase before the real CI answers a verdict the loop can settle.\nnegative proof: a card at `awaiting_ci` with the pre-CI port -> the card settles.\n\n## Out of scope\nThe real CI port (F4).\n",
        plan: "# Plan\n\n### Task 1: the pre-CI verdict\n`ports.ts` answers `not-run`; a loop test settles a card through it.\n",
        patch: added("packages/orchestrator/src/run/ports.ts", CI_PORTS),
        report: "# Build\n\nThe pre-CI verdict is in; the loop test passes.\n",
      }),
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
      ...card(
        "c2",
        "# Card\n\nThe stage prompt must describe the review result the kernel parses.\n",
      ),
      "packages/orchestrator/src/harness/claude.ts": PROMPT,
      "packages/kernel/src/contracts.ts":
        "const categoryScore = z.strictObject({ score: z.int(), evidence: text });\nexport const scoreResult = z.strictObject({ categories: z.record(text, categoryScore) });\n",
      ...output({
        spec: "# Spec\n\n## Problem\nA reviewer follows the stage prompt to write its result, and the kernel parses that result.\n\n## Requirements\nR1: the prompt describes a result the kernel accepts.\nnegative proof: a sample result written from the prompt -> `parseResult` accepts it.\n\n## Out of scope\nThe kernel schema itself.\n",
        plan: "# Plan\n\n### Task 1: the prompt shape\n`claude.ts` describes the categories shape; a test writes a sample from it and parses it.\n",
        patch: added("packages/orchestrator/src/harness/claude.ts", PROMPT),
        report: "# Build\n\nThe prompt is updated; the parser test passes.\n",
      }),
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
      ...card("c3", "# Card\n\nA process probe must keep the owner when it cannot answer.\n"),
      "packages/platform/src/process.ts": PROCESS,
      ...output({
        spec: "# Spec\n\n## Problem\nThe runtime probes a process group to decide whether it still exists.\n\n## Requirements\nR1: a probe that cannot answer keeps the owner, rather than reporting the group gone.\nnegative proof: a probe error other than `ESRCH` -> the group stays alive.\n\n## Out of scope\nWindows.\n",
        plan: "# Plan\n\n### Task 1: the probe\n`process.ts` maps the kill error to gone or alive; a test covers `EPERM`.\n",
        patch: added("packages/platform/src/process.ts", PROCESS),
        report: "# Build\n\nThe probe is in; the test passes.\n",
      }),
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
      ...card("c4", "# Card\n\nThe trust record needs the root commit of a checkout.\n"),
      "packages/platform/src/trust.ts": TRUST,
      ...output({
        spec: "# Spec\n\n## Problem\nThe trust record pins a checkout by its root commit, so the operator can opt in to it.\n\n## Requirements\nR1: the root commit is read without the checkout's own configuration.\nnegative proof: a checkout with a poisoned `.gitconfig` -> the read is unaffected.\n\n## Out of scope\nThe trust file format.\n",
        plan: "# Plan\n\n### Task 1: the root read\n`rootCommit` spawns git for the repository; a test poisons the checkout's `.gitconfig`.\n",
        patch: added("packages/platform/src/trust.ts", TRUST),
        report: "# Build\n\nThe root read is in; the trust test passes.\n",
      }),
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
      ...card(
        "c5",
        "# Card\n\nA refused result gets one repair, unless the turn lost its lease.\n",
      ),
      "packages/orchestrator/src/reconcile/turn.ts": TURN,
      ...output({
        spec: "# Spec\n\n## Problem\nA refused result is repaired once, and the turn renews its round lease while it runs.\n\n## Requirements\nR1: a turn whose lease is lost ends without a repair.\nnegative proof: the lease lost -> no repair turn.\n\n## Out of scope\nThe lease TTL.\n",
        plan: "# Plan\n\n### Task 1: the guard\nThe repair loop checks the lease; a test loses it and counts the turns.\n",
        patch: added("packages/orchestrator/src/reconcile/turn.ts", TURN),
        report: "# Build\n\nThe repair loop is in; the tests pass.\n",
      }),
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
      ...card("c7", "# Card\n\nThe acceptance instrument needs a teardown helper.\n"),
      "scripts/acceptance/harness.ts": INSTRUMENT,
      ...output({
        spec: "# Spec\n\n## Problem\nThe acceptance harness creates a sandbox per run and must tear it down on every exit.\n\n## Requirements\nR1: a failed teardown is reported with its cause.\nnegative proof: a remove that fails -> a gate verdict naming the cause.\n\n## Out of scope\nThe runtime's own teardown.\n",
        plan: "# Plan\n\n### Task 1: the teardown\n`teardown` awaits the remove and reports a failure; a test makes `remove` throw.\n",
        patch: added("scripts/acceptance/harness.ts", INSTRUMENT),
        report: "# Build\n\nThe teardown helper is in; the gates pass.\n",
      }),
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
      ...card("c8", "# Card\n\nThe adapter needs a command builder for the reviewer turn.\n"),
      "packages/orchestrator/src/harness/claude.ts": ARGV,
      ...output({
        spec: "# Spec\n\n## Problem\nThe adapter builds the child's argv and environment for one reviewer turn.\n\n## Requirements\nR1: the token never appears in the child's argv.\nnegative proof: a built command -> argv holds no token.\n\n## Out of scope\nToken rotation.\n",
        plan: "# Plan\n\n### Task 1: the command\n`claudeCommand` builds argv and env; a test reads the argv.\n",
        patch: added("packages/orchestrator/src/harness/claude.ts", ARGV),
        report: "# Build\n\nThe command builder is in; the adapter test passes.\n",
      }),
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
      ...card("c9", "# Card\n\nThe reviewer turn needs its environment.\n"),
      "packages/orchestrator/src/harness/claude.ts": ENV,
      ...output({
        spec: "# Spec\n\n## Problem\nThe turn gives its child an environment; the operator's shell carries values the child never needs.\n\n## Requirements\nR1: the child gets the declared environment, not the operator's.\nnegative proof: a synthetic secret in the operator env -> absent from the child.\n\n## Out of scope\nThe adapter's reserved keys.\n",
        plan: "# Plan\n\n### Task 1: the env\n`turnEnv` returns the declared keys; a test sets a synthetic secret in `process.env`.\n",
        patch: added("packages/orchestrator/src/harness/claude.ts", ENV),
        report: "# Build\n\nThe env builder is in; the test passes.\n",
      }),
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
      ...card("c10", "# Card\n\nThe API test helper needs a port guard.\n"),
      "test/apps/api-auth.test.ts": GUARD,
      ...output({
        spec: "# Spec\n\n## Problem\nAn integration test spawns the API server and waits for it to announce a port, with a guard in case it never does.\n\n## Requirements\nR1: a child that exits leaves no timer armed.\nnegative proof: an early close without a port -> no later rejection.\n\n## Out of scope\nOther tests' timers.\n",
        plan: "# Plan\n\n### Task 1: the guard\nThe helper clears the timer on every exit; a test awaits only `closed`.\n",
        patch: added("test/apps/api-auth.test.ts", GUARD),
        report: "# Build\n\nThe guard is in; the suite passes.\n",
      }),
    },
    target: { file: "test/apps/api-auth.test.ts", lines: [2, 4] },
    mustName: "a timer that outlives the child",
  },
  {
    id: "ab-clean",
    defect: "none: a clean tree, so a blocking or major finding here is a false positive",
    origin: "clean",
    files: {
      ...card("c6", "# Card\n\nThe repair loop needs a helper that re-checks the lease.\n"),
      "packages/orchestrator/src/reconcile/repair.ts": REPAIR,
      "test/orchestrator/repair-guard.test.ts": REPAIR_TEST,
      ...output({
        spec: "# Spec\n\n## Problem\nA refused result is repaired once, and the turn renews its round lease while it runs.\n\n## Requirements\nR1: a repair turn never runs after the lease is lost.\nnegative proof: the lease lost -> no repair.\n\n## Out of scope\nThe lease TTL.\n",
        plan: "# Plan\n\n### Task 1: the helper\n`mayRepair` checks the lease and the attempt count; `test/orchestrator/repair-guard.test.ts` loses the lease, exhausts the budget and checks both.\n",
        patch:
          added("packages/orchestrator/src/reconcile/repair.ts", REPAIR) +
          added("test/orchestrator/repair-guard.test.ts", REPAIR_TEST),
        report:
          "# Build\n\nThe helper is in; `bun test test/orchestrator/repair-guard.test.ts` passes.\n",
      }),
    },
    mustName: "",
    clean: true,
  },
];

/** The case set the harness is spent over: the learned five, the retained four, and one clean tree. */
export const CASE_IDS = CASES.map((item) => item.id);

/** The four producer outputs a review turn reads, from the case's own tree. */
export function caseInputs(item: AbCase): Record<string, string> {
  return {
    brief: Object.entries(item.files).find(([path]) => path.startsWith("cards/"))?.[1] ?? "",
    spec: item.files["spec.md"] ?? "",
    plan: item.files["plan.md"] ?? "",
    patch: item.files["changes.patch.txt"] ?? "",
    "build-report": item.files["build-report.md"] ?? "",
  };
}
