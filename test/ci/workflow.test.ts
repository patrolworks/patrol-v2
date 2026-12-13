/**
 * The Markdown linter comes from the lockfile, never from `npx` (T14, issue #5).
 *
 * The workflow is read as text: no `npx` and no `--yes` may appear in it, the Markdown job must install from the frozen
 * lockfile before it lints, and the linter must be an exact dev dependency whose integrity `bun.lock` records. A
 * floating version or a missing integrity entry fails the case, so the gate cannot drift back to a fetched linter.
 *
 * Usage: bun test test/ci
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dir, "../..");
const workflow = readFileSync(join(REPO, ".github/workflows/ci.yml"), "utf8");
const manifest = JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as {
  devDependencies?: Record<string, string>;
};
const lock = readFileSync(join(REPO, "bun.lock"), "utf8");

test("the workflow fetches no tool through npx", () => {
  const offenders = workflow
    .split("\n")
    .flatMap((line, index) =>
      !line.trimStart().startsWith("#") && /\bnpx\b|--yes/.test(line)
        ? [`line ${index + 1}: ${line.trim()}`]
        : [],
    );
  expect(offenders).toEqual([]);
});

test("the markdown job installs from the frozen lockfile before it lints", () => {
  const job = workflow.slice(workflow.indexOf("\n  markdown:"), workflow.indexOf("\n  hygiene:"));
  const install = job.indexOf("bun install --frozen-lockfile");
  const lint = job.indexOf("bun run lint:md");
  expect({ foundInstall: install >= 0, installBeforeLint: install >= 0 && install < lint }).toEqual(
    {
      foundInstall: true,
      installBeforeLint: true,
    },
  );
});

test("the linter is an exact dev dependency with its integrity in bun.lock", () => {
  const pinned = manifest.devDependencies?.["markdownlint-cli2"] ?? "";
  const entry = /"markdownlint-cli2": \["markdownlint-cli2@([^"]+)"[^\n]*"sha512-[^"]+"/.exec(lock);
  expect({ pinned, exact: /^\d+\.\d+\.\d+$/.test(pinned), locked: entry?.[1] }).toEqual({
    pinned,
    exact: true,
    locked: pinned,
  });
});
