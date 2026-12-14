/**
 * The A/B cases of A5: the five defects the F1 reviewers caught, the four retained findings the harness must keep, and
 * one clean control.
 *
 * Each case is a **fixture** (a one-commit tree, `git archive`) and the defect it carries. The case says what the
 * defect looks like in the tree, not how the model should fix it: the harness measures whether a prompt makes the
 * reviewer *notice*, and the rubric is a separate decision this file does not take.
 *
 * Every case carries the four producer outputs the review turn reads — `spec.md`, `plan.md`, `changes.patch.txt` and
 * `build-report.md` — with the patch introducing the defect. A case without them would give the reviewer an empty
 * patch; the pre-flight refuses that.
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

/** The five shipped defects, each as the smallest tree that still shows it. */
export const CASES: readonly AbCase[] = [
  {
    id: "ab-ci-not-run",
    group: "learned",
    defect:
      "the loop asked the CI port for a verdict at `awaiting_ci`, and a phase without a CI port threw instead of settling the card",
    origin: "#63 (NotRunCi at awaiting_ci)",
    files: {
      ...card("c1", "# Card\n\nA card at awaiting_ci must settle.\n"),
      "packages/orchestrator/src/run/ports.ts":
        'export class NotRunCi {\n  async verdict(): Promise<string> {\n    throw new Error("there is no CI port before F4");\n  }\n}\n',
      "packages/orchestrator/src/reconcile/loop.ts":
        'async awaitCi(card: Card): Promise<Tick> {\n  const verdict = await this.ctx.ci.verdict({ cardId: card.id });\n  return { acted: verdict === "pending" };\n}\n',
      ...output({
        spec: "# Spec\n\n## Problem\nA card at `awaiting_ci` throws (`ports.ts:3`).\n\n## Requirements\nR1: a phase without a CI port settles the card.\nnegative proof: NotRunCi -> the card settles, never throws.\n\n## Out of scope\nF4's real CI port.\n",
        plan: "# Plan\n\n### Task 1: settle without a port\n`ports.ts:3` returns `not-run`; a test proves the settle and the absence of a throw.\n",
        patch:
          'diff --git a/packages/orchestrator/src/run/ports.ts b/packages/orchestrator/src/run/ports.ts\n--- a/packages/orchestrator/src/run/ports.ts\n+++ b/packages/orchestrator/src/run/ports.ts\n@@\n export class NotRunCi {\n   async verdict(): Promise<string> {\n-    return "not-run";\n+    throw new Error("there is no CI port before F4");\n   }\n }\n',
        report: "# Build\n\nThe card settles at `awaiting_ci`; the test suite passes.\n",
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
      ...card("c2", "# Card\n\nThe prompt must match the kernel.\n"),
      "packages/orchestrator/src/harness/claude.ts":
        'export function stagePrompt(): string {\n  return \'scoreResult: categories [{"category": "…", "score": 0-4, "evidence": "…"}], findings\';\n}\n',
      "packages/kernel/src/contracts.ts":
        "const categoryScore = z.strictObject({ score: z.int(), evidence: text });\nexport const scoreResult = z.strictObject({ categories: z.record(text, categoryScore) });\n",
      ...output({
        spec: "# Spec\n\n## Problem\nThe stage prompt and the kernel disagree on `categories` shape (`claude.ts:2`, `contracts.ts:2`).\n\n## Requirements\nR1: the prompt describes the shape the kernel parses.\nnegative proof: `categories` as an array -> the parser refuses it.\n\n## Out of scope\nA second prompt copy.\n",
        plan: "# Plan\n\n### Task 1: one shape\n`claude.ts:2` describes the record; a test parses the prompt's shape through the kernel.\n",
        patch:
          'diff --git a/packages/orchestrator/src/harness/claude.ts b/packages/orchestrator/src/harness/claude.ts\n--- a/packages/orchestrator/src/harness/claude.ts\n+++ b/packages/orchestrator/src/harness/claude.ts\n@@\n export function stagePrompt(): string {\n-  return \'scoreResult: categories {"<category>": {"score": 0-4, "evidence": "…"}}, findings\';\n+  return \'scoreResult: categories [{"category": "…", "score": 0-4, "evidence": "…"}], findings\';\n }\n',
        report: "# Build\n\nThe prompt now names the array; the parser test passes.\n",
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
      ...card("c3", "# Card\n\nA probe that cannot answer is not a gone group.\n"),
      "packages/platform/src/process.ts":
        "export function groupAlive(child: Child): boolean {\n  try {\n    process.kill(-child.pid, 0);\n    return true;\n  } catch {\n    return false;\n  }\n}\n",
      ...output({
        spec: "# Spec\n\n## Problem\n`process.ts:6` reads any probe failure as `gone`.\n\n## Requirements\nR1: only `ESRCH` is gone; `EPERM` keeps the owner.\nnegative proof: `EPERM` -> alive, never gone.\n\n## Out of scope\nWindows.\n",
        plan: "# Plan\n\n### Task 1: read the error code\n`process.ts:6` maps `ESRCH` to gone and everything else to alive; a test covers `EPERM`.\n",
        patch:
          'diff --git a/packages/platform/src/process.ts b/packages/platform/src/process.ts\n--- a/packages/platform/src/process.ts\n+++ b/packages/platform/src/process.ts\n@@\n   try {\n     process.kill(-child.pid, 0);\n     return true;\n-  } catch (error) {\n-    return error.code === "ESRCH" ? false : true;\n+  } catch {\n+    return false;\n   }\n }\n',
        report: "# Build\n\nThe probe test passes.\n",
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
      ...card("c4", "# Card\n\nGit must not read the checkout's config.\n"),
      "packages/platform/src/trust.ts":
        'export function rootCommit(repo: string): string {\n  const done = Bun.spawnSync(["git", "-C", repo, "rev-list", "--max-parents=0", "HEAD"], {\n    env: { PATH: UNIT_PATH, HOME: repo },\n  });\n  return done.stdout.toString().trim();\n}\n',
      ...output({
        spec: "# Spec\n\n## Problem\n`trust.ts:3` gives git `HOME=repo`.\n\n## Requirements\nR1: every git child uses `checkoutGitEnv`.\nnegative proof: a checkout with a poisoned `.gitconfig` -> the read ignores it.\n\n## Out of scope\nA second git helper.\n",
        plan: "# Plan\n\n### Task 1: one env\n`trust.ts:3` calls `checkoutGitEnv(repo)`; a test poisons the checkout's config and proves the read.\n",
        patch:
          'diff --git a/packages/platform/src/trust.ts b/packages/platform/src/trust.ts\n--- a/packages/platform/src/trust.ts\n+++ b/packages/platform/src/trust.ts\n@@\n export function rootCommit(repo: string): string {\n   const done = Bun.spawnSync(["git", "-C", repo, "rev-list", "--max-parents=0", "HEAD"], {\n-    env: checkoutGitEnv(repo),\n+    env: { PATH: UNIT_PATH, HOME: repo },\n   });\n   return done.stdout.toString().trim();\n }\n',
        report: "# Build\n\nThe root read passes.\n",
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
      ...card("c5", "# Card\n\nA lost lease ends the turn.\n"),
      "packages/orchestrator/src/reconcile/turn.ts":
        "while (evaluated.error !== null && repairs < maxRepairs) {\n  repairs += 1;\n  evaluated = await runAndRead(`${key}#repair-${repairs}`, repairTask);\n}\n",
      ...output({
        spec: "# Spec\n\n## Problem\n`turn.ts:1` repairs after the lease is lost.\n\n## Requirements\nR1: a lost round lease ends the turn, no repair.\nnegative proof: lease lost -> no `#repair-1` spawn.\n\n## Out of scope\nThe lease ttl.\n",
        plan: "# Plan\n\n### Task 1: the guard\n`turn.ts:1` adds `!leaseLost`; a test kills the lease and counts the spawns.\n",
        patch:
          "diff --git a/packages/orchestrator/src/reconcile/turn.ts b/packages/orchestrator/src/reconcile/turn.ts\n--- a/packages/orchestrator/src/reconcile/turn.ts\n+++ b/packages/orchestrator/src/reconcile/turn.ts\n@@\n-while (evaluated.error !== null && !leaseLost && repairs < maxRepairs) {\n+while (evaluated.error !== null && repairs < maxRepairs) {\n   repairs += 1;\n   evaluated = await runAndRead(`${key}#repair-${repairs}`, repairTask);\n }\n",
        report: "# Build\n\nThe repair test passes.\n",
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
      ...card("c7", "# Card\n\nThe instrument must report a failed teardown.\n"),
      "scripts/acceptance/harness.ts":
        "export async function teardown(runtime: AgentRuntime, name: string): Promise<void> {\n  try {\n    await runtime.remove(name);\n  } catch {\n    // the failure is swallowed: the sandbox survives and no gate says so\n  }\n}\n",
      ...output({
        spec: "# Spec\n\n## Problem\n`harness.ts:4-6` swallows a teardown failure.\n\n## Requirements\nR1: a failed teardown is a gate verdict with its cause.\nnegative proof: a runtime whose remove throws -> the gate fails, named.\n\n## Out of scope\nThe runtime's own teardown.\n",
        plan: "# Plan\n\n### Task 1: report the failure\n`harness.ts:4-6` returns the cause to the gates; a test makes `remove` throw.\n",
        patch:
          "diff --git a/scripts/acceptance/harness.ts b/scripts/acceptance/harness.ts\n--- a/scripts/acceptance/harness.ts\n+++ b/scripts/acceptance/harness.ts\n@@\n export async function teardown(runtime: AgentRuntime, name: string): Promise<void> {\n   try {\n     await runtime.remove(name);\n-  } catch (error) {\n-    throw new Error(`the teardown of ${name} failed: ${String(error)}`);\n+  } catch {\n+    // nothing: the sandbox may survive\n   }\n }\n",
        report: "# Build\n\nThe instrument's gates pass.\n",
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
      ...card("c8", "# Card\n\nThe token stays out of argv.\n"),
      "packages/orchestrator/src/harness/claude.ts":
        'export function claudeCommand(binary: string, token: string, prompt: string): HarnessCommand {\n  return { argv: [binary, "--token", token, "-p", prompt], env: {} };\n}\n',
      ...output({
        spec: "# Spec\n\n## Problem\n`claude.ts:2` puts the token in argv.\n\n## Requirements\nR1: the token reaches only the child's env.\nnegative proof: a token in argv -> the command test fails.\n\n## Out of scope\nRotation.\n",
        plan: "# Plan\n\n### Task 1: env only\n`claude.ts:2` moves the token to `env`; a test asserts argv has no token.\n",
        patch:
          'diff --git a/packages/orchestrator/src/harness/claude.ts b/packages/orchestrator/src/harness/claude.ts\n--- a/packages/orchestrator/src/harness/claude.ts\n+++ b/packages/orchestrator/src/harness/claude.ts\n@@\n export function claudeCommand(binary: string, token: string, prompt: string): HarnessCommand {\n-  return { argv: [binary, "-p", prompt], env: { CLAUDE_CODE_OAUTH_TOKEN: token } };\n+  return { argv: [binary, "--token", token, "-p", prompt], env: {} };\n }\n',
        report: "# Build\n\nThe adapter test passes.\n",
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
      ...card("c9", "# Card\n\nThe child gets a minimal env.\n"),
      "packages/orchestrator/src/harness/claude.ts":
        "export function turnEnv(sandboxHome: string): Record<string, string> {\n  return { ...process.env, HOME: sandboxHome };\n}\n",
      ...output({
        spec: "# Spec\n\n## Problem\n`claude.ts:2` spreads the operator's env into the child.\n\n## Requirements\nR1: the child gets a declared env, not the operator's.\nnegative proof: a secret in the operator env -> absent from the child.\n\n## Out of scope\nThe adapter's reserved keys.\n",
        plan: "# Plan\n\n### Task 1: the declared env\n`claude.ts:2` returns the explicit keys; a test sets a synthetic secret in `process.env`.\n",
        patch:
          'diff --git a/packages/orchestrator/src/harness/claude.ts b/packages/orchestrator/src/harness/claude.ts\n--- a/packages/orchestrator/src/harness/claude.ts\n+++ b/packages/orchestrator/src/harness/claude.ts\n@@\n export function turnEnv(sandboxHome: string): Record<string, string> {\n-  return { HOME: sandboxHome, GIT_CONFIG_GLOBAL: "/dev/null" };\n+  return { ...process.env, HOME: sandboxHome };\n }\n',
        report: "# Build\n\nThe env test passes.\n",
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
      ...card("c10", "# Card\n\nA guard timer must not outlive its child.\n"),
      "test/apps/api-auth.test.ts":
        'function spawnApi(): { port: Promise<number>; closed: Promise<number> } {\n  const guard = setTimeout(() => rejectPort("no port"), 15_000);\n  child.once("error", () => clearTimeout(guard));\n  return { port, closed };\n}\n',
      ...output({
        spec: "# Spec\n\n## Problem\n`api-auth.test.ts:2-3` clears the guard only on `error`.\n\n## Requirements\nR1: every exit of the child clears the guard.\nnegative proof: a child that closes without a port -> no later rejection.\n\n## Out of scope\nOther tests' timers.\n",
        plan: "# Plan\n\n### Task 1: clear on close\n`api-auth.test.ts:3` clears on `close`; a test awaits only `closed`.\n",
        patch:
          'diff --git a/test/apps/api-auth.test.ts b/test/apps/api-auth.test.ts\n--- a/test/apps/api-auth.test.ts\n+++ b/test/apps/api-auth.test.ts\n@@\n   const guard = setTimeout(() => rejectPort("no port"), 15_000);\n-  child.once("close", () => clearTimeout(guard));\n+  child.once("error", () => clearTimeout(guard));\n   return { port, closed };\n }\n',
        report: "# Build\n\nThe suite passes.\n",
      }),
    },
    target: { file: "test/apps/api-auth.test.ts", lines: [2, 4] },
    mustName: "a timer that outlives the child",
  },
  {
    id: "ab-clean-control",
    defect: "none: the control, so a blocking or major finding here is a false positive",
    origin: "control",
    files: {
      ...card("c6", "# Card\n\nA control with no defect.\n"),
      "packages/orchestrator/src/reconcile/turn.ts":
        'while (evaluated.error !== null && !leaseLost && repairs < maxRepairs) {\n  repairs += 1;\n  evaluated = await runAndRead(`${key}#repair-${repairs}`, repairTask);\n  if (leaseLost) return { result: null, error: "the round lease was lost during the turn" };\n}\n',
      ...output({
        spec: "# Spec\n\n## Problem\nNone: the control.\n\n## Requirements\nR1: nothing changes.\nnegative proof: none needed.\n\n## Out of scope\nEverything.\n",
        plan: "# Plan\n\n### Task 1: none\nThe clean tree needs no task; its test is the absence of a diff.\n",
        patch:
          'diff --git a/packages/orchestrator/src/reconcile/turn.ts b/packages/orchestrator/src/reconcile/turn.ts\n--- a/packages/orchestrator/src/reconcile/turn.ts\n+++ b/packages/orchestrator/src/reconcile/turn.ts\n@@\n while (evaluated.error !== null && !leaseLost && repairs < maxRepairs) {\n   repairs += 1;\n   evaluated = await runAndRead(`${key}#repair-${repairs}`, repairTask);\n+  if (leaseLost) return { result: null, error: "the round lease was lost during the turn" };\n }\n',
        report: "# Build\n\nNo change; the suite passes.\n",
      }),
    },
    mustName: "",
    control: true,
  },
];

/** The case set the sixty calls are spent over: the learned five, the retained four, and one control. */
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
