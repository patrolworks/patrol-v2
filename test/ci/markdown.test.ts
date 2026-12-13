/**
 * The Markdown lint ignores a `node_modules` at any depth (T14, issue #21).
 *
 * The real linter runs with the repository's own `.markdownlint-cli2.jsonc` against a scratch tree, so the ignore
 * glob is what the tool reads, not a rule restated here: a long line inside `packages/kernel/node_modules/` is not
 * linted, and the same line outside `node_modules` still fails with its diagnostic (a case that proves the run
 * happened). The linter is the exact dev dependency of `bun.lock` (issue #5); a missing binary fails the case.
 *
 * Usage: bun test test/ci
 */
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { execPath } from "node:process";

const REPO = resolve(import.meta.dir, "../..");
const CONFIG = join(REPO, ".markdownlint-cli2.jsonc");
const CLI = join(REPO, "node_modules/markdownlint-cli2/markdownlint-cli2-bin.mjs");
const LONG = `${"word ".repeat(40).trim()}\n`;

function scratch(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "patrol-markdown-"));
  copyFileSync(CONFIG, join(root, ".markdownlint-cli2.jsonc"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

function lint(root: string): { code: number; output: string } {
  const done = spawnSync(execPath, [CLI], { cwd: root, encoding: "utf8" });
  if (done.error !== undefined) throw done.error;
  return { code: done.status ?? -1, output: `${done.stdout}${done.stderr}` };
}

test("a Markdown file inside a nested node_modules is not linted", () => {
  const root = scratch({
    "README.md": "# Root\n\nclean\n",
    "packages/kernel/node_modules/zod/README.md": `# zod\n\n${LONG}`,
  });
  try {
    const result = lint(root);
    expect({
      code: result.code,
      lintedTheVendoredFile: result.output.includes("zod/README.md"),
    }).toEqual({ code: 0, lintedTheVendoredFile: false });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a Markdown file outside node_modules is still linted", () => {
  const root = scratch({ "docs/long.md": `# Long\n\n${LONG}` });
  try {
    const result = lint(root);
    expect({
      code: result.code,
      hasDiagnostic: result.output.includes("docs/long.md:3:121 error MD013"),
    }).toEqual({ code: 1, hasDiagnostic: true });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
