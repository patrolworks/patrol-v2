/**
 * The guards of the tree, each with the red case that proves it can fail (T18).
 *
 * This file is the one place the set is enumerated. `scripts/ci/check-guard-reds.ts` discovers the guards of the tree
 * — every `export function assert*` of packages/testing/src/guards.ts and every scripts/ci/check-*.ts — and fails
 * when one of them is absent here, when an entry names a guard that no longer exists, when an entry has no red case,
 * or when the case it names is not in the test file it names. A case proves a guard when it disables the guard or
 * feeds the input the guard must refuse, and requires that failure.
 */

export type RedCase = { readonly file: string; readonly case: string };
export type Guard = { readonly guard: string; readonly what: string; readonly reds: RedCase[] };

/** The code guards of @patrolworks/testing, over the product tree. */
const FUNCTIONS: Guard[] = [
  {
    guard: "assertImportDirection",
    what: "A1, O5, C1: the layer direction, kernel purity, unknown packages and the forbidden modules",
    reds: [
      {
        file: "test/testing/imports.test.ts",
        case: "one negative proof per direction and package rule (O5, C1, C1b)",
      },
      {
        file: "test/testing/imports.test.ts",
        case: "one negative proof per forbidden module, including the Apple engine (O5b, C1b)",
      },
      {
        file: "test/testing/imports.test.ts",
        case: "an unreadable package directory fails the guard, never passes silently",
      },
    ],
  },
  {
    guard: "assertNoSwallowedCatch",
    what: "Issue #6: a swallowed failure is never a result",
    reds: [
      { file: "test/testing/catch.test.ts", case: "the three swallowed shapes fail the guard" },
    ],
  },
  {
    guard: "assertLineLimit",
    what: "A20: the 600-line product file limit, and a scan error is a failure",
    reds: [
      {
        file: "test/testing/fitness.test.ts",
        case: "a 601-line product file fails the limit, and 600 passes",
      },
      {
        file: "test/testing/fitness.test.ts",
        case: "a scan error fails the line-limit guard, distinct from the 601-line proof",
      },
    ],
  },
  {
    guard: "assertProcessReads",
    what: "A3: process reads stay at the composition root, and no machine path is in product code",
    reds: [
      {
        file: "test/testing/guards.test.ts",
        case: "a process read and a machine path in product code fail the guard",
      },
    ],
  },
  {
    guard: "assertGitEnv",
    what: "A7: every git spawn in the product runs under checkoutGitEnv",
    reds: [
      {
        file: "test/testing/guards.test.ts",
        case: "a git spawn without checkoutGitEnv fails the guard",
      },
    ],
  },
  {
    guard: "assertPrivateRead",
    what: "A7: a private file is read through readPrivateFile (O_NOFOLLOW), never with a following read",
    reds: [
      {
        file: "test/testing/guards.test.ts",
        case: "a private file read without the helper fails the guard",
      },
    ],
  },
  {
    guard: "assertNoChildProcessNamespace",
    what: "A4: product code imports the child-process entry point by name, never through a namespace alias",
    reds: [
      {
        file: "test/testing/guards.test.ts",
        case: "a namespace import of node:child_process fails the guard",
      },
    ],
  },
  {
    guard: "assertNoSpread",
    what: "A4: no product code spreads the operator environment into a child",
    reds: [
      { file: "test/testing/guards.test.ts", case: "an inherited environment fails the guard" },
    ],
  },
  {
    guard: "assertOutputBoundary",
    what: "A9, T5: only the output boundary writes, and the redacting logger keeps the secret out of the sink",
    reds: [
      {
        file: "test/testing/guards.test.ts",
        case: "a direct stdout write outside the boundary fails the guard",
      },
      {
        file: "test/platform/log.test.ts",
        case: "known values and independent patterns are redacted",
      },
    ],
  },
  {
    guard: "assertNoLocale",
    what: "A14: no locale-dependent comparison or formatting",
    reds: [{ file: "test/testing/guards.test.ts", case: "a locale comparison fails the guard" }],
  },
  {
    guard: "assertNoHistoryWords",
    what: "A16: no compatibility narration in product code",
    reds: [{ file: "test/testing/guards.test.ts", case: "a history word fails the guard" }],
  },
  {
    guard: "assertKernelEntropy",
    what: "A5: the kernel holds no entropy or random source",
    reds: [
      {
        file: "test/testing/guards.test.ts",
        case: "an entropy source in the kernel fails the guard",
      },
    ],
  },
  {
    guard: "assertSecretBoundary",
    what: "A6, B5: a secret file is read only through the platform secret module",
    reds: [
      {
        file: "test/testing/guards.test.ts",
        case: "a direct secret read outside the boundary fails the guard",
      },
    ],
  },
];

/** The CI gates: a check that can pass when it should refuse is not a gate. */
const SCRIPTS: Guard[] = [
  {
    guard: "scripts/ci/check-machine-paths.ts",
    what: "T14, class 20: no machine path in a public repository",
    reds: [
      { file: "test/ci/checks.test.ts", case: "a home path fails" },
      { file: "test/ci/checks.test.ts", case: "a tracked file that cannot be read fails" },
      { file: "test/ci/checks.test.ts", case: "zero text files fails" },
    ],
  },
  {
    guard: "scripts/ci/check-inheritance-map.ts",
    what: "A20: every row parses, and every package directory is named by a row",
    reds: [
      { file: "test/ci/checks.test.ts", case: "an unmapped package fails" },
      { file: "test/ci/checks.test.ts", case: "a row with a missing cell fails" },
    ],
  },
  {
    guard: "scripts/ci/check-links.ts",
    what: "T15: a relative link resolves to a file, and its anchor to a heading",
    reds: [
      { file: "test/ci/checks.test.ts", case: "a link to a missing file fails" },
      { file: "test/ci/checks.test.ts", case: "a link to a missing heading fails" },
      { file: "test/ci/checks.test.ts", case: "zero Markdown files fails" },
    ],
  },
  {
    guard: "scripts/ci/check-pr.ts",
    what: "T13: the body names the head, and the title follows the convention",
    reds: [
      {
        file: "test/ci/checks.test.ts",
        case: "a wrong full head with the right short prefix elsewhere fails",
      },
      { file: "test/ci/checks.test.ts", case: "a short head fails" },
      { file: "test/ci/checks.test.ts", case: "two Head lines fail" },
      { file: "test/ci/checks.test.ts", case: "a missing Evidence section fails" },
      { file: "test/ci/checks.test.ts", case: "a bad title fails" },
    ],
  },
  {
    guard: "scripts/ci/check-lesson.ts",
    what: "T16: a Lesson the body cites exists in the Lessons of docs/standards",
    reds: [
      { file: "test/ci/checks.test.ts", case: "a Lesson the body cites but nobody wrote fails" },
      { file: "test/ci/checks.test.ts", case: "a Lesson section of free prose fails" },
      { file: "test/ci/checks.test.ts", case: "a body with no Lesson section fails" },
      {
        file: "test/ci/checks.test.ts",
        case: "an anchor that exists only in another standards file fails",
      },
      {
        file: "test/ci/checks.test.ts",
        case: "the template's commented guidance above none passes",
      },
    ],
  },
  {
    guard: "scripts/ci/check-seen-red.ts",
    what: "T17: every path:line the Seen red table cites exists at the head",
    reds: [
      { file: "test/ci/checks.test.ts", case: "a cited line past the end of the file fails" },
      { file: "test/ci/checks.test.ts", case: "a cited file that is not in the tree fails" },
      { file: "test/ci/checks.test.ts", case: "an empty Seen red table fails" },
    ],
  },
  {
    guard: "scripts/ci/check-guard-reds.ts",
    what: "T18: every guard is enumerated here with a red case that exists",
    reds: [
      { file: "test/ci/checks.test.ts", case: "a guard of the tree with no entry fails" },
      {
        file: "test/ci/checks.test.ts",
        case: "an entry with a red case the test file does not hold fails",
      },
    ],
  },
];

export const GUARDS: Guard[] = [...FUNCTIONS, ...SCRIPTS];
