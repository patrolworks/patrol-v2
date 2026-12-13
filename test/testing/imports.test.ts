import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertImportDirection } from "@patrolworks/testing";

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "patrol-imports-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const pkg = (name: string) => JSON.stringify({ name, private: true });

test("the clean tree has no direction error", () => {
  const root = tree({
    "packages/kernel/package.json": pkg("@patrolworks/kernel"),
    "packages/kernel/src/index.ts": 'import "node:fs";\n',
  });
  try {
    expect(assertImportDirection(root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("one negative proof per direction", () => {
  const cases: { files: Record<string, string>; expected: string }[] = [
    {
      files: {
        "packages/kernel/package.json": pkg("@patrolworks/kernel"),
        "packages/kernel/src/index.ts": 'import "@patrolworks/orchestrator";\n',
      },
      expected: "kernel imports orchestrator",
    },
    {
      files: {
        "packages/platform/package.json": pkg("@patrolworks/platform"),
        "packages/platform/src/index.ts": 'import "@patrolworks/patrol";\n',
      },
      expected: "package imports an app",
    },
    {
      files: {
        "apps/patrol/package.json": pkg("@patrolworks/patrol"),
        "apps/patrol/src/index.ts": 'import "@patrolworks/testing";\n',
      },
      expected: "product code imports the testing package",
    },
  ];
  for (const { files, expected } of cases) {
    const root = tree(files);
    try {
      expect(assertImportDirection(root).join(" ")).toContain(expected);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }
});

test("one negative proof per forbidden module (O5b)", () => {
  for (const specifier of ["docker", "openshell", "postgres", "@patrolworks/omni"]) {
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
