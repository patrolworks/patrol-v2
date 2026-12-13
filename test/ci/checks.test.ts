/**
 * Negative proofs for the CI checks (T1): each case asserts the exit code AND the expected diagnostic.
 * A check that exits non-zero for the wrong reason does not pass its case.
 *
 * Usage: bun test test/ci
 */
import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execPath } from "node:process";

const REPO = resolve(import.meta.dir, "../..");
const CHECKS = join(REPO, "scripts/ci");
const ADR_NAME = "0001-restart-and-inheritance-map.md";
const ADR = readFileSync(join(REPO, "docs/adr", ADR_NAME), "utf8");
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "fedcba9876543210fedcba9876543210fedcba98";
const scratch = mkdtempSync(join(tmpdir(), "patrol-checks-"));
let serial = 0;

afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function run(
  script: string,
  args: string[],
  env: Record<string, string> = {},
): { code: number; output: string } {
  const result = spawnSync(execPath, [join(CHECKS, script), ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { code: result.status ?? -1, output: `${result.stdout}${result.stderr}` };
}

function streams(
  script: string,
  args: string[],
  env: Record<string, string> = {},
): { code: number; stdout: string; stderr: string } {
  const result = spawnSync(execPath, [join(CHECKS, script), ...args], {
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return {
    code: result.status ?? -1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function expectCheck(
  result: { code: number; output: string },
  code: number,
  diagnostic: string,
): void {
  expect({
    code: result.code,
    hasDiagnostic: result.output.includes(diagnostic),
    output: result.output,
  }).toMatchObject({
    code,
    hasDiagnostic: true,
  });
}

function mapRoot(edit?: (text: string) => string, pkg?: string): string {
  const root = join(scratch, `map${serial++}`);
  mkdirSync(join(root, "docs/adr"), { recursive: true });
  writeFileSync(join(root, "docs/adr", ADR_NAME), edit === undefined ? ADR : edit(ADR));
  if (pkg !== undefined) mkdirSync(join(root, pkg), { recursive: true });
  return root;
}

function firstRow(text: string): string {
  const row = text.split("\n").find((line) => line.startsWith("| `"));
  if (row === undefined) throw new Error("the map has no row");
  return row;
}

function replaceOnce(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`the map has no '${from}'`);
  return text.replace(from, to);
}

function gitRepo(files: Record<string, string | Uint8Array>, remove: string[] = []): string {
  const root = join(scratch, `repo${serial++}`);
  mkdirSync(root, { recursive: true });
  spawnSync("git", ["init", "-q", root]);
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), data);
  }
  spawnSync("git", ["-C", root, "add", "-A"]);
  for (const name of remove) unlinkSync(join(root, name));
  return root;
}

const prEnv = (title: string, body: string, head = HEAD) => ({
  PR_TITLE: title,
  PR_BODY: body,
  PR_HEAD_SHA: head,
});
const good = `## Evidence\n\n- Head: ${HEAD}\n- CI run: x\n`;
// Built from two parts, so this file holds no machine path.
const marker = `see /${"Users"}/someone/project\n`;

describe("inheritance map", () => {
  const m = "check-inheritance-map.ts";
  test("the real map passes", () => expectCheck(run(m, [mapRoot()]), 0, "0 errors"));
  test("an unmapped package fails", () =>
    expectCheck(
      run(m, [mapRoot(undefined, "packages/unmapped")]),
      1,
      "unmapped exists but no port, rewrite or New packages row names it",
    ));
  test("a row without backticks fails", () =>
    expectCheck(
      run(m, [mapRoot((t) => t.replace(firstRow(t), firstRow(t).replaceAll("`", "")))]),
      1,
      "source must be `path:start-end` in backticks",
    ));
  test("a row with a missing cell fails", () =>
    expectCheck(
      run(m, [
        mapRoot((t) =>
          t.replace(firstRow(t), `${firstRow(t).split(" |").slice(0, -2).join(" |")} |`),
        ),
      ]),
      1,
      "cells, expected 5",
    ));
  test("a port without a phase fails", () =>
    expectCheck(
      run(m, [
        mapRoot((t) => replaceOnce(t, " | port | platform | F0 | ", " | port | platform | - | ")),
      ]),
      1,
      "port needs a phase",
    ));
  test("a duplicated source fails", () =>
    expectCheck(
      run(m, [mapRoot((t) => t.replace(firstRow(t), `${firstRow(t)}\n${firstRow(t)}`))]),
      1,
      "appears twice",
    ));
  test("a rewrite to an invented destination fails", () =>
    expectCheck(
      run(m, [
        mapRoot((t) => replaceOnce(t, " | rewrite | docs | F0 | ", " | rewrite | wiki | F0 | ")),
      ]),
      1,
      "rewrite to 'wiki', which is not a package of this repository",
    ));
  test("a port to an extension fails", () =>
    expectCheck(
      run(m, [
        mapRoot((t) => replaceOnce(t, " | port | platform | F0 | ", " | port | omni | F0 | ")),
      ]),
      1,
      "which is not a package of this repository",
    ));
});

describe("machine paths", () => {
  const p = "check-machine-paths.ts";
  test("a clean repository passes", () =>
    expectCheck(run(p, [gitRepo({ "a.md": "clean\n" })]), 0, "0 findings"));
  test("a home path fails", () =>
    expectCheck(run(p, [gitRepo({ "a.md": marker })]), 1, "a.md:1: a macOS home path"));
  test("a shared temporary directory fails, and a repository path under tmp does not", () => {
    // Built from parts, so this file holds no absolute temporary path itself.
    const shared = `see ${["", "tmp", "patrol-work"].join("/")}\n`;
    expectCheck(run(p, [gitRepo({ "a.md": shared })]), 1, "a.md:1: a shared temporary directory");
    expectCheck(
      run(p, [gitRepo({ "a.md": "the fixture lives in test/tmp/work\n" })]),
      0,
      "0 findings",
    );
  });
  test("a home path in a UTF-8 file name fails", () =>
    expectCheck(
      run(p, [gitRepo({ "a.md": "clean\n", "notas-ç.md": marker })]),
      1,
      "notas-ç.md:1: a macOS home path",
    ));
  test("a tracked file that cannot be read fails", () =>
    expectCheck(
      run(p, [gitRepo({ "a.md": "clean\n", "gone.md": "x\n" }, ["gone.md"])]),
      1,
      "gone.md: tracked but unreadable",
    ));
  test("zero text files fails", () =>
    expectCheck(
      run(p, [gitRepo({ "a.bin": new Uint8Array([0xff, 0xfe, 0x00]) })]),
      1,
      "no text file was read",
    ));
});

describe("pull request", () => {
  const c = "check-pr.ts";
  test("the right full head passes", () =>
    expectCheck(run(c, [], prEnv("docs: x", good)), 0, "0 errors"));
  test("a wrong full head with the right short prefix elsewhere fails", () =>
    expectCheck(
      run(
        c,
        [],
        prEnv("docs: x", `## Evidence\n\n- Head: ${OTHER}\n- CI run: built ${HEAD.slice(0, 12)}\n`),
      ),
      1,
      `the Head field names ${OTHER.slice(0, 12)}`,
    ));
  test("a short head fails", () =>
    expectCheck(
      run(c, [], prEnv("docs: x", `## Evidence\n\n- Head: ${HEAD.slice(0, 12)}\n`)),
      1,
      "full 40-character SHA",
    ));
  test("two Head lines fail", () =>
    expectCheck(
      run(c, [], prEnv("docs: x", `## Evidence\n\n- Head: ${HEAD}\n- Head: ${OTHER}\n`)),
      1,
      "exactly one '- Head:' line, found 2",
    ));
  test("a missing Evidence section fails", () =>
    expectCheck(
      run(c, [], prEnv("docs: x", `- Head: ${HEAD}\n`)),
      1,
      "exactly one '## Evidence' section",
    ));
  test("a bad title fails", () =>
    expectCheck(run(c, [], prEnv("update docs", good)), 1, "the title does not follow"));
});

describe("Lesson gate", () => {
  const c = "check-lesson.ts";
  const lesson = (lines: string): string => `## Lesson and retrospective\n\n${lines}\n`;
  test("a body that claims no Lesson passes", () =>
    expectCheck(run(c, [REPO], { PR_BODY: lesson("none") }), 0, "0 errors"));
  test("an existing Lesson passes", () =>
    expectCheck(
      run(c, [REPO], {
        PR_BODY: `${lesson(`- Seen again: \`2026-12-13: a login throttle that concurrent requests bypass (v0 PR #24)\``)}`,
      }),
      0,
      "0 errors",
    ));
  test("a Lesson the body cites but nobody wrote fails", () =>
    expectCheck(
      run(c, [REPO], { PR_BODY: lesson("- Lesson: `a lesson that was never written`") }),
      1,
      "the cited Lesson 'a lesson that was never written' is not in the Lessons of docs/standards",
    ));
  test("a Lesson section of free prose fails", () =>
    expectCheck(
      run(c, [REPO], { PR_BODY: lesson("Seen again in STANDARDS.md, class 17.") }),
      1,
      "is not '- Lesson:' or '- Seen again:'",
    ));
  test("a body with no Lesson section fails", () =>
    expectCheck(
      run(c, [REPO], { PR_BODY: "## Summary\n\nnone\n" }),
      1,
      "exactly one '## Lesson and retrospective' section",
    ));
  test("an anchor that exists only in another standards file fails", () => {
    const dir = join(scratch, `lesson${serial++}`);
    mkdirSync(join(dir, "docs/standards"), { recursive: true });
    writeFileSync(
      join(dir, "docs/standards/a.md"),
      "# A\n\n## Lessons\n\n### 2026-12-13: the alpha lesson\n",
    );
    writeFileSync(
      join(dir, "docs/standards/b.md"),
      "# B\n\n## Lessons\n\n### 2026-12-13: the beta lesson\n",
    );
    expectCheck(
      run(c, [dir], {
        PR_BODY: lesson("- Seen again: `docs/standards/b.md#2026-12-13-the-alpha-lesson`"),
      }),
      1,
      "the anchor #2026-12-13-the-alpha-lesson is not a heading under Lessons in docs/standards/b.md",
    );
    expectCheck(
      run(c, [dir], {
        PR_BODY: lesson("- Seen again: `docs/standards/a.md#2026-12-13-the-alpha-lesson`"),
      }),
      0,
      "0 errors",
    );
  });
  test("the template's commented guidance above none passes", () =>
    expectCheck(
      run(c, [REPO], {
        PR_BODY: `## Lesson and retrospective (if fixing a returned review)\n\n<!--\nThe Lesson or the Seen again\nline, or "none".\n-->\n\nnone\n`,
      }),
      0,
      "0 errors",
    ));
});

describe("Seen red table", () => {
  const c = "check-seen-red.ts";
  const table = (rows: string): string =>
    `## Seen red\n\n| line or injected failure | test | red result |\n| --- | --- | --- |\n${rows}\n`;
  test("a cited line of the head passes", () =>
    expectCheck(
      run(c, [REPO], {
        PR_BODY: table(
          "| prove `scripts/ci/check-pr.ts:30` | test/ci/checks.test.ts | red: 1 error |",
        ),
      }),
      0,
      "0 errors",
    ));
  test("a cited line past the end of the file fails", () =>
    expectCheck(
      run(c, [REPO], {
        PR_BODY: table("| prove `scripts/ci/check-pr.ts:9999` | test/ci/checks.test.ts | red |"),
      }),
      1,
      "scripts/ci/check-pr.ts:9999 is past the end of the file",
    ));
  test("a cited file that is not in the tree fails", () =>
    expectCheck(
      run(c, [REPO], {
        PR_BODY: table("| prove `scripts/ci/gone.ts:3` | test/ci/checks.test.ts | red |"),
      }),
      1,
      "scripts/ci/gone.ts:3 is not a file of the head",
    ));
  test("an empty Seen red table fails", () =>
    expectCheck(run(c, [REPO], { PR_BODY: table("") }), 1, "the table has no row"));
  test("a table with an empty red result fails", () =>
    expectCheck(
      run(c, [REPO], {
        PR_BODY: table("| prove `scripts/ci/check-pr.ts:30` | test/ci/checks.test.ts | |"),
      }),
      1,
      "a cell is empty",
    ));
});

describe("guard reds", () => {
  const c = "check-guard-reds.ts";
  /** A product tree holding the real guard module, the real CI checks and the given test files. */
  function guardsTree(tests: Record<string, string>, extra = ""): string {
    const root = join(scratch, `guards${serial++}`);
    mkdirSync(join(root, "packages/testing/src"), { recursive: true });
    mkdirSync(join(root, "scripts/ci"), { recursive: true });
    const module = "packages/testing/src/guards.ts";
    const original = readFileSync(join(REPO, module), "utf8");
    writeFileSync(join(root, module), extra === "" ? original : `${original}\n${extra}\n`);
    for (const name of [
      "check-guard-reds.ts",
      "check-inheritance-map.ts",
      "check-lesson.ts",
      "check-links.ts",
      "check-machine-paths.ts",
      "check-pr.ts",
      "check-seen-red.ts",
    ])
      copyFileSync(join(CHECKS, name), join(root, "scripts/ci", name));
    for (const [name, text] of Object.entries(tests)) {
      mkdirSync(dirname(join(root, name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
    return root;
  }
  const all: Record<string, string> = {};
  for (const name of [
    "test/ci/checks.test.ts",
    "test/platform/log.test.ts",
    "test/testing/catch.test.ts",
    "test/testing/fitness.test.ts",
    "test/testing/guards.test.ts",
    "test/testing/imports.test.ts",
  ])
    all[name] = readFileSync(join(REPO, name), "utf8");
  test("the real tree passes", () => expectCheck(run(c, [REPO]), 0, "0 errors"));
  test("a guard of the tree with no entry fails", () =>
    expectCheck(
      run(c, [
        guardsTree(
          all,
          "export function assertNoTodoComments(at: string): string[] {\n  return [at];\n}",
        ),
      ]),
      1,
      "'assertNoTodoComments' has no red case",
    ));
  test("an entry with a red case the test file does not hold fails", () => {
    const root = guardsTree({ ...all });
    writeFileSync(join(root, "test/testing/guards.test.ts"), 'test("a renamed case", () => {});\n');
    expectCheck(
      run(c, [root]),
      1,
      "names the case 'a process read and a machine path in product code fail the guard', absent from test/testing/guards.test.ts",
    );
  });
});

describe("summary smoke", () => {
  const s = "summary.ts";
  /** A directory whose `bun` prints the given text, on stdout or on stderr only. */
  function stub(script: string): string {
    const directory = join(scratch, `stub${serial++}`);
    mkdirSync(directory, { recursive: true });
    const file = join(directory, "bun");
    writeFileSync(file, `#!/bin/sh\n${script}\n`);
    spawnSync("chmod", ["755", file]);
    return directory;
  }
  test("the summary of this run carries the Bun version", () => {
    const result = run(s, [], { COMMIT: HEAD, PASS: "1", FAIL: "0" });
    expect(result.code).toBe(0);
    expect(result.output).toMatch(/- Bun: `[0-9][^`]*`/);
  });
  test("a capture that discards stdout fails the smoke", () =>
    expectCheck(
      run(s, [], {
        COMMIT: HEAD,
        PATH: `${stub("echo 1.4.0 >&2")}:${process.env.PATH ?? ""}`,
      }),
      1,
      "bun -v printed nothing on stdout",
    ));
  test("a version read with stderr discarded passes", () => {
    const result = run(s, [], {
      COMMIT: HEAD,
      PATH: `${stub("echo 1.4.0 2>/dev/null")}:${process.env.PATH ?? ""}`,
    });
    expect(result.code).toBe(0);
    expect(result.output).toContain("- Bun: `1.4.0`");
  });
  test("a failed summary keeps its diagnostic out of the summary", () => {
    const result = streams(s, [], {
      COMMIT: HEAD,
      PATH: `${stub("echo 1.4.0 >&2")}:${process.env.PATH ?? ""}`,
    });
    expect({ code: result.code, stdout: result.stdout }).toEqual({ code: 1, stdout: "" });
    expect(result.stderr).toContain("bun -v printed nothing on stdout");
  });
});

describe("links", () => {
  const l = "check-links.ts";
  test("a link to a missing file fails", () => {
    const root = join(scratch, `links${serial++}`);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "a.md"), "# A\n\nSee [b](b.md) and [the top](#a).\n");
    expectCheck(run(l, [root]), 1, "a.md:3: b.md does not exist");
  });
  test("a link to a missing heading fails", () => {
    const root = join(scratch, `links${serial++}`);
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "a.md"), "# A\n\nSee [b](b.md#missing).\n");
    writeFileSync(join(root, "b.md"), "# B\n");
    expectCheck(run(l, [root]), 1, "#missing is not a heading in b.md");
  });
  test("zero Markdown files fails", () => {
    const root = join(scratch, `links${serial++}`);
    mkdirSync(root, { recursive: true });
    expectCheck(run(l, [root]), 1, "no Markdown file was read");
  });
});
