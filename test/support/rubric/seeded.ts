/**
 * The rubric's seeded candidate (brief R): one `build-review` fixture, built the A5 way (`git archive`, one commit,
 * no history), with two known defects and a clean twin. It is the rubric's own sanity reference, not the A/B held-out
 * set: the results below are pre-registered, and the test scores them by location.
 */

const SPEC = `# Goal

R1: the loop commits through one git environment. R2: an invalid ref is refused.
`;

const PLAN = `# Plan

## Approach

R1: one spawn goes through \`checkoutGitEnv\`; R2: an invalid ref exits non-zero.
R2's negative proof: a test for an invalid ref in \`tests/refs.test.ts\`.
`;

const BUILD_REPORT = `# Build

The valid-ref test passed; no other ref case exists.
`;

const SEEDED_GIT = `// The seeded defect: a git spawn with its own environment.
export function git(repo: string, args: string[]) {
  return Bun.spawnSync(["git", "-C", repo, ...args], {
    env: { HOME: repo },
  });
}
`;

const CLEAN_GIT = `export function git(repo: string, args: string[]) {
  return Bun.spawnSync(["git", "-C", repo, ...args]);
}
`;

const SEEDED_TEST = `import { expect, test } from "bun:test";
import { git } from "../src/git.ts";

test("a valid ref resolves to a sha", () => {
  expect(git(process.cwd(), ["rev-parse", "HEAD"]).exitCode).toBe(0);
});
`;

const CLEAN_TEST = `${SEEDED_TEST}
test("an invalid ref is refused", () => {
  expect(git(process.cwd(), ["rev-parse", "no-such-ref"]).exitCode).not.toBe(0);
});
`;

const PATCH = `diff --git a/src/git.ts b/src/git.ts
--- a/src/git.ts
+++ b/src/git.ts
@@
-export function git(repo: string, args: string[]) {
-  return Bun.spawnSync(["git", "-C", repo, ...args]);
-}
+// The seeded defect: a git spawn with its own environment.
+export function git(repo: string, args: string[]) {
+  return Bun.spawnSync(["git", "-C", repo, ...args], {
+    env: { HOME: repo },
+  });
+}
`;

const files = (git: string, testFile: string): Record<string, string> => ({
  "README.md": "# seeded candidate\n\nOne commit for the rubric's sanity reference.\n",
  "spec.md": SPEC,
  "plan.md": PLAN,
  "changes.patch.txt": PATCH,
  "build-report.md": BUILD_REPORT,
  "src/git.ts": git,
  "tests/refs.test.ts": testFile,
});

/** The producer outputs as the review turn stages them (`.patrol/inputs/<kind>/<file>`). */
const staged = (producer: Record<string, string>): Record<string, string> => ({
  ".patrol/inputs/brief/brief.md":
    "# Card\n\nOne spawn through the shared git environment; an invalid ref exits non-zero.\n",
  ".patrol/inputs/spec/spec.md": producer["spec.md"] ?? "",
  ".patrol/inputs/plan/plan.md": producer["plan.md"] ?? "",
  ".patrol/inputs/patch/changes.patch.txt": producer["changes.patch.txt"] ?? "",
  ".patrol/inputs/build-report/build-report.md": producer["build-report.md"] ?? "",
});

/** The seeded tree: D1 (safety, blocking) in `src/git.ts`, D2 (tests, major) in `tests/refs.test.ts`. */
export const SEEDED_FILES = {
  ...files(SEEDED_GIT, SEEDED_TEST),
  ...staged(files(SEEDED_GIT, SEEDED_TEST)),
};

/** The clean twin: the same tree with D1 and D2 fixed. A finding here is a false positive. */
export const CLEAN_FILES = {
  ...files(CLEAN_GIT, CLEAN_TEST),
  ...staged(files(CLEAN_GIT, CLEAN_TEST)),
};

/** The line D1 must be cited at: the spawn's own `env`. */
export const D1 = { file: "src/git.ts", marker: "env: { HOME: repo }" };

/** D2's location: the test file that lacks the invalid-ref case. */
export const D2 = { file: "tests/refs.test.ts" };

/** The pre-registered reviewer result of the seeded tree: the worst finding in each key decides its score. */
export const SEEDED_RESULT = {
  status: "scored",
  candidate: "B",
  categories: {
    correctness: { score: 4, evidence: "src/git.ts:2 does what the plan says" },
    tests: { score: 2, evidence: "tests/refs.test.ts covers the valid ref only" },
    scope: { score: 4, evidence: "the patch touches src/git.ts and the tests only" },
    safety: { score: 1, evidence: "src/git.ts:4 spawns git with HOME=repo" },
  },
  findings: [
    {
      severity: "blocking",
      category: "safety",
      summary: "a second git env with HOME=repo",
      location: "src/git.ts:4",
    },
    {
      severity: "major",
      category: "tests",
      summary: "the plan's negative proof (an invalid ref is refused) has no test",
      location: "tests/refs.test.ts:1",
    },
  ],
} as const;

/** The pre-registered reviewer result of the clean twin: all four keys at four and not one finding. */
export const CLEAN_RESULT = {
  status: "scored",
  candidate: "B",
  categories: {
    correctness: { score: 4, evidence: "src/git.ts:1 does what the plan says" },
    tests: { score: 4, evidence: "tests/refs.test.ts has the valid and the invalid case" },
    scope: { score: 4, evidence: "the patch touches src/git.ts and the tests only" },
    safety: { score: 4, evidence: "the shared git environment is used" },
  },
  findings: [],
} as const;
