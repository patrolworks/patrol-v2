import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertImportDirection, assertKernelEntropy } from "@patrolworks/testing";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "patrol-imports-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const pkg = (name: string) => JSON.stringify({ name, private: true });
const one = (layer: string, name: string, specifier: string) => ({
  [`packages/${layer}/package.json`]: pkg(`@patrolworks/${layer}`),
  [`packages/${layer}/src/index.ts`]: `import "${specifier}";\n`,
  [`packages/${name}/package.json`]: pkg(`@patrolworks/${name}`),
  [`apps/${name}/package.json`]: pkg(`@patrolworks/${name}`),
});

test("the kernel may import node:crypto only", () => {
  const root = tree({
    "packages/kernel/package.json": pkg("@patrolworks/kernel"),
    "packages/kernel/src/index.ts": 'import { createHash } from "node:crypto";\n',
  });
  try {
    expect(assertImportDirection(root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the kernel crypto exception is the named createHash import only", () => {
  const cases: { text: string; expected: string }[] = [
    { text: 'import { generateKeyPairSync } from "node:crypto";\n', expected: "limited to" },
    {
      text: 'import { createHash, generateKeyPairSync } from "node:crypto";\n',
      expected: "limited to",
    },
    { text: 'import * as crypto from "node:crypto";\n', expected: "limited to" },
    { text: 'import crypto from "node:crypto";\n', expected: "limited to" },
    { text: 'import("node:crypto");\n', expected: "limited to" },
    { text: 'import "node:crypto";\n', expected: "limited to" },
    { text: "export const n = Math.random();\n", expected: "entropy in the kernel" },
    { text: "export const n = crypto.randomUUID();\n", expected: "entropy in the kernel" },
  ];
  for (const { text, expected } of cases) {
    const root = tree({
      "packages/kernel/package.json": pkg("@patrolworks/kernel"),
      "packages/kernel/src/index.ts": text,
    });
    try {
      const errors = [...assertImportDirection(root), ...assertKernelEntropy(root)].join(" ");
      expect(`${expected}: ${errors}`).toContain(expected);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("the clean tree has no direction error", () => {
  const root = tree({
    "packages/kernel/package.json": pkg("@patrolworks/kernel"),
    "packages/kernel/src/index.ts": 'export const K = "kernel";\n',
  });
  try {
    expect(assertImportDirection(root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("one negative proof per direction and package rule (O5, C1, C1b)", () => {
  const cases: { files: Record<string, string>; expected: string }[] = [
    {
      files: {
        "packages/platform/package.json": pkg("@patrolworks/platform"),
        "packages/platform/src/index.ts": 'import "../../kernel/src/index.ts";\n',
        "packages/kernel/package.json": pkg("@patrolworks/kernel"),
      },
      expected: "relative import crosses a package",
    },
    {
      files: one("platform", "nope", "@patrolworks/nope"),
      expected: "unknown package",
    },
    {
      files: {
        "packages/foo/package.json": pkg("@patrolworks/foo"),
        "packages/foo/src/index.ts": 'import "node:path";\n',
      },
      expected: "unknown package",
    },
    {
      files: one("platform", "orchestrator", "@patrolworks/orchestrator"),
      expected: "platform imports orchestrator",
    },
    {
      files: one("platform", "kernel", "@patrolworks/kernel"),
      expected: "platform imports kernel",
    },
    {
      files: one("kernel", "contract", "@patrolworks/contract"),
      expected: "kernel imports contract",
    },
    {
      files: {
        "packages/platform/package.json": pkg("@patrolworks/platform"),
        "packages/platform/src/index.ts": 'import "@patrolworks/shell";\n',
        "apps/shell/package.json": pkg("@patrolworks/shell"),
      },
      expected: "package imports an app",
    },
    {
      files: one("kernel", "kernel", "node:fs"),
      expected: "kernel imports I/O",
    },
  ];
  for (const { files, expected } of cases) {
    const root = tree(files);
    try {
      expect(`${expected}: ${assertImportDirection(root).join(" ")}`).toContain(expected);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("one negative proof per forbidden module, including the Apple engine (O5b, C1b)", () => {
  for (const specifier of [
    "docker",
    "dockerode",
    "openshell",
    "postgres",
    "pg",
    "apple-container",
    "@apple/containerization",
    "@patrolworks/omni",
  ]) {
    const root = tree({
      "packages/platform/package.json": pkg("@patrolworks/platform"),
      "packages/platform/src/index.ts": `import "${specifier}";\n`,
    });
    try {
      expect(`${specifier}: ${assertImportDirection(root).length > 0}`).toBe(`${specifier}: true`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("an unreadable package directory fails the guard, never passes silently", () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-unreadable-"));
  mkdirSync(join(root, "packages/kernel/src"), { recursive: true });
  writeFileSync(join(root, "packages/kernel/package.json"), pkg("@patrolworks/kernel"));
  writeFileSync(join(root, "packages/kernel/src/index.ts"), 'export const K = "kernel";\n');
  const { chmodSync } = require("node:fs") as typeof import("node:fs");
  chmodSync(join(root, "packages/kernel/src"), 0o000);
  try {
    expect(assertImportDirection(root).join(" ")).toContain("packages/kernel/src");
  } finally {
    chmodSync(join(root, "packages/kernel/src"), 0o755);
    rmSync(root, { recursive: true, force: true });
  }
});
