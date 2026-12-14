import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertImportDirection,
  assertKernelEntropy,
  assertNoChildProcessNamespace,
  assertNoHistoryWords,
  assertNoLocale,
  assertNoSpread,
  assertNoSwallowedCatch,
  assertOutputBoundary,
  assertProcessReads,
  assertSecretBoundary,
} from "@patrolworks/testing";

const root = join(import.meta.dir, "..", "..");
const pkg = JSON.stringify({ name: "@patrolworks/kernel", private: true });
// Built from parts, so this file holds no machine path.
const home = `/${"Users"}/someone/project`;

/** A one-package product tree holding the given source text. */
function tree(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "patrol-guards-"));
  mkdirSync(join(dir, "packages/kernel/src"), { recursive: true });
  writeFileSync(join(dir, "packages/kernel/package.json"), pkg);
  writeFileSync(join(dir, "packages/kernel/src/index.ts"), text);
  return dir;
}

function red(guard: (at: string) => string[], text: string, diagnostic: string): void {
  const dir = tree(text);
  try {
    expect(guard(dir).join(" ")).toContain(diagnostic);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function green(guard: (at: string) => string[], text: string): void {
  const dir = tree(text);
  try {
    expect(guard(dir)).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the live tree passes every code guard", () => {
  expect(assertProcessReads(root)).toEqual([]);
  expect(assertNoSpread(root)).toEqual([]);
  expect(assertNoLocale(root)).toEqual([]);
  expect(assertNoHistoryWords(root)).toEqual([]);
  expect(assertSecretBoundary(root)).toEqual([]);
  expect(assertImportDirection(root)).toEqual([]);
  expect(assertNoSwallowedCatch(root)).toEqual([]);
  expect(assertOutputBoundary(root)).toEqual([]);
  expect(assertNoChildProcessNamespace(root)).toEqual([]);
  expect(assertKernelEntropy(root)).toEqual([]);
});

function contractTree(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "patrol-guards-contract-"));
  mkdirSync(join(dir, "packages/contract/src"), { recursive: true });
  writeFileSync(
    join(dir, "packages/contract/package.json"),
    JSON.stringify({ name: "@patrolworks/contract", private: true }),
  );
  writeFileSync(join(dir, "packages/contract/src/index.ts"), text);
  return dir;
}

test("the contract imports no Patrol package (A4a)", () => {
  const dir = contractTree('import { decide } from "@patrolworks/kernel";\n');
  try {
    expect(assertImportDirection(dir).join(" ")).toContain("contract imports kernel");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a namespace import of node:child_process fails the guard", () => {
  // `import * as cp from "node:child_process"` hides every spawn behind an alias the env check cannot see (#60).
  red(
    assertNoChildProcessNamespace,
    'import * as cp from "node:child_process";\n',
    "namespace import",
  );
  // The named import is the shape the product must use: the guard says nothing about it.
  const named = tree(
    'import { execFileSync } from "node:child_process";\nexport const run = (a: string) => execFileSync(a);\n',
  );
  try {
    expect(assertNoChildProcessNamespace(named)).toEqual([]);
  } finally {
    rmSync(named, { recursive: true, force: true });
  }
});

test("a process read and a machine path in product code fail the guard", () => {
  red(assertProcessReads, 'export const home = process.env["HOME"];\n', "process read");
  red(assertProcessReads, `export const at = "${home}";\n`, "machine path");
});

test("an inherited environment fails the guard", () => {
  red(assertNoSpread, "export const env = { ...process.env };\n", "inherited environment");
  // Beyond the literal (audit #49): spacing variants, whole assignment, and Object.assign all inherit.
  red(assertNoSpread, "export const env = { ... process.env };\n", "inherited environment");
  red(assertNoSpread, "export const opts = { env: process.env };\n", "inherited environment");
  red(
    assertNoSpread,
    "export const env = Object.assign({}, process.env);\n",
    "inherited environment",
  );
  // The omission: a spawn whose options carry no env inherits by default (the forge bug shape).
  red(
    assertNoSpread,
    'import { execFile } from "node:child_process";\nexport const run = () => execFile("git", ["status"], { encoding: "utf8" }, () => undefined);\n',
    "spawn without env",
  );
  // Every child_process entry point and every env source (audit #49 delta, claude R1): one red per shape.
  red(
    assertNoSpread,
    'import { execFileSync } from "node:child_process";\nexport const run = () => execFileSync("git", ["status"]);\n',
    "spawn without env",
  );
  red(
    assertNoSpread,
    'import { execSync } from "node:child_process";\nexport const run = () => execSync("git status");\n',
    "spawn without env",
  );
  red(
    assertNoSpread,
    'import { fork } from "node:child_process";\nexport const run = () => fork("./worker.mjs");\n',
    "spawn without env",
  );
  red(assertNoSpread, "export const run = () => Bun.$`git status`;\n", "spawn without env");
  red(
    assertNoSpread,
    'export const run = () => Bun.spawnSync(["git", "status"], { env: { ...Bun.env } });\n',
    "inherited environment",
  );
  red(assertNoSpread, "export const env = { ...import.meta.env };\n", "inherited environment");
  // Explicit env in the call, or options built as a variable in the same file, stay green.
  green(
    assertNoSpread,
    'import { execFile } from "node:child_process";\nexport const run = () => execFile("git", ["status"], { encoding: "utf8", env: { PATH: "/bin" } }, () => undefined);\n',
  );
  green(
    assertNoSpread,
    "export const run = (cmd: string[], options: object) => Bun.spawn(cmd, options);\n",
  );
  green(
    assertNoSpread,
    'import { execFileSync, fork } from "node:child_process";\nexport const run = () => { execFileSync("git", ["status"], { env: { PATH: "/bin" } }); return fork("./worker.mjs", [], { env: { PATH: "/bin" } }); };\n',
  );
});

test("a direct stdout write outside the boundary fails the guard", () => {
  red(assertOutputBoundary, 'process.stdout.write("hi");\n', "direct output");
  // The acceptance scripts are inside the boundary too (audit #53): a direct write there fails as well.
  const dir = tree("export const ok = 1;\n");
  try {
    mkdirSync(join(dir, "scripts/acceptance"), { recursive: true });
    writeFileSync(
      join(dir, "scripts/acceptance-f1d.ts"),
      'process.stderr.write("gate x failed: secret\\n");\n',
    );
    expect(assertOutputBoundary(dir).join(" ")).toContain("direct output");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a locale comparison fails the guard", () => {
  red(
    assertNoLocale,
    "export const order = (a: string, b: string) => a.localeCompare(b);\n",
    "locale",
  );
});

test("a history word fails the guard", () => {
  red(assertNoHistoryWords, "// a legacy path is kept below\n", "history word");
});

test("a direct secret read outside the boundary fails the guard", () => {
  red(
    assertSecretBoundary,
    'import { readFileSync } from "node:fs";\nexport const read = (at: string) => readFileSync(at + "/secret.env", "utf8");\n',
    "direct secret read",
  );
});

test("an entropy source in the kernel fails the guard", () => {
  red(assertKernelEntropy, "export const key = Math.random();\n", "entropy in the kernel");
});
