import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertGitEnv,
  assertImportDirection,
  assertKernelEntropy,
  assertNoChildProcessNamespace,
  assertNoHistoryWords,
  assertNoLocale,
  assertNoSpread,
  assertNoSwallowedCatch,
  assertOutputBoundary,
  assertPrivateRead,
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
  expect(assertGitEnv(root)).toEqual([]);
  expect(assertPrivateRead(root)).toEqual([]);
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

test("a git spawn without checkoutGitEnv fails the guard", () => {
  red(
    assertGitEnv,
    'export const run = () => Bun.spawnSync(["git", "status"], { env: { HOME: "/tmp" } });\n',
    "git spawn without checkoutGitEnv",
  );
  // The control: a spawn whose env comes from the shared helper is what the product must do.
  const ok = tree(
    'import { checkoutGitEnv } from "@patrolworks/platform";\nexport const run = (home: string) => Bun.spawnSync(["git", "status"], { env: checkoutGitEnv(home) });\n',
  );
  try {
    expect(assertGitEnv(ok)).toEqual([]);
  } finally {
    rmSync(ok, { recursive: true, force: true });
  }
});

test("a second definition of the git environment fails the guard (#78 R1)", () => {
  // `reconcile/git.ts` used to build its own `GIT_CONFIG_*` env and the file-level rule excused it. The flags belong to
  // `trust.ts` (and the harness's documented git flags); anywhere else they are a second definition.
  red(
    assertGitEnv,
    'export const env = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };\n',
    "a second definition of the git environment",
  );
});

test("a private file read without the helper fails the guard", () => {
  red(
    assertPrivateRead,
    'import { readFileSync } from "node:fs";\nexport const read = (p: string) => readFileSync(p + "/secret.env", "utf8");\n',
    "private file read without readPrivateFile",
  );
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

test("an identifier bound to a literal env, and a readPrivateFile in a comment, are residues (#79)", () => {
  // An `env` identifier accepted by the per-call rule is accepted only when what it is bound to is the shared env.
  red(
    assertGitEnv,
    'const env = { HOME: "/tmp", GIT_TERMINAL_PROMPT: "0" };\nexport const run = () => Bun.spawnSync(["git", "status"], { env });\n',
    "git spawn without checkoutGitEnv",
  );
  // A file that only mentions `readPrivateFile` in prose does not read privately.
  red(
    assertPrivateRead,
    '// the helper readPrivateFile would follow an O_NOFOLLOW open, but this line does not use it\nexport const read = (p: string) => readFileSync(p + "/secret.env", "utf8");\n',
    "private file read without readPrivateFile",
  );
  // The cross-line shape: the secret-looking path is built on the line above the read.
  red(
    assertPrivateRead,
    'export const read = (dir: string) => {\n  const at = `${dir}/secrets/token`;\n  return readFileSync(at, "utf8");\n};\n',
    "private file read without readPrivateFile",
  );
});

test("a local helper returning a literal env, and the last binding before the call, decide the spawn (#80)", () => {
  // A call to a helper this file defines is held to the shared env: `mk` builds a literal, so the spawn is refused.
  red(
    assertGitEnv,
    'const mk = (r: string) => ({ HOME: r, PATH: "/usr/bin" });\nexport const run = (r: string) => Bun.spawnSync(["git", "status"], { env: mk(r) });\n',
    "git spawn without checkoutGitEnv",
  );
  // The SECOND `env` binding is the one the call sees: a good binding earlier in the file does not excuse it.
  red(
    assertGitEnv,
    'export const a = (h: string) => { const env = checkoutGitEnv(h); return Bun.spawnSync(["git", "log"], { env }); };\nexport const b = (r: string) => { const env = { HOME: r }; return Bun.spawnSync(["git", "status"], { env }); };\n',
    "git spawn without checkoutGitEnv",
  );
  // The controls: a local helper that spreads the shared env, and a file whose last binding is the shared one.
  for (const source of [
    'const mk = (r: string) => ({ ...checkoutGitEnv(r), GIT_AUTHOR_NAME: "x" });\nexport const run = (r: string) => Bun.spawnSync(["git", "status"], { env: mk(r) });\n',
    'export const b = (h: string) => { const env = checkoutGitEnv(h); return Bun.spawnSync(["git", "status"], { env }); };\n',
  ]) {
    const ok = tree(source);
    try {
      expect(assertGitEnv(ok)).toEqual([]);
    } finally {
      rmSync(ok, { recursive: true, force: true });
    }
  }
});

test("an env bound to a local helper's literal return is refused too (#81)", () => {
  // The form #81 named: the identifier is not the call at the spawn, it is bound to a call on the line above.
  red(
    assertGitEnv,
    'const mk = (r: string) => ({ HOME: r, PATH: "/usr/bin" });\nexport const f = (r: string) => { const env = mk(r); return Bun.spawnSync(["git", "status"], { env }); };\n',
    "git spawn without checkoutGitEnv",
  );
  // The controls: the same shape with a helper that spreads the shared env, and an imported helper (the documented limit).
  for (const source of [
    'const mk = (r: string) => ({ ...checkoutGitEnv(r), GIT_AUTHOR_NAME: "x" });\nexport const f = (r: string) => { const env = mk(r); return Bun.spawnSync(["git", "status"], { env }); };\n',
    'import { envFor } from "@patrolworks/platform";\nexport const f = (r: string) => { const env = envFor(r); return Bun.spawnSync(["git", "status"], { env }); };\n',
  ]) {
    const ok = tree(source);
    try {
      expect(assertGitEnv(ok)).toEqual([]);
    } finally {
      rmSync(ok, { recursive: true, force: true });
    }
  }
});
