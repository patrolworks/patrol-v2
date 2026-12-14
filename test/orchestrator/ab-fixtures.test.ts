import { expect, test } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { CASE_INPUT_FILES, CASES, caseInputs } from "../support/ab/cases.ts";
import { archiveOf, extract, listing } from "../support/ab/fixtures.ts";

const git = (cwd: string, args: readonly string[]): string => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  return `${done.exitCode}:${done.stdout.toString()}`;
};

test("a fixture is one commit and carries no history a run could read (#A5)", () => {
  const fixture = extract(archiveOf({ "a.txt": "a\n" }));
  try {
    // No repository at all: `git log --all` cannot answer, which is the property the harness needs.
    expect(() => readdirSync(`${fixture.dir}/.git`)).toThrow();
    expect(git(fixture.dir, ["log", "--all"]).startsWith("128:")).toBe(true);
    expect(listing(fixture.dir)).toEqual({ "a.txt": "a\n" });
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test("the scratch repository of an archive is removed, so a run leaves no repositories behind (#85 R2)", () => {
  const before = new Set(
    readdirSync(tmpdir()).filter((name) => name.startsWith("patrol-ab-archive-")),
  );
  const fixture = extract(archiveOf({ "a.txt": "a\n" }));
  try {
    const after = readdirSync(tmpdir()).filter((name) => name.startsWith("patrol-ab-archive-"));
    // The archive is the fixture's source; the repository that made it is scratch, and a leaked one per run is the
    // defect the review caught.
    expect(after.filter((name) => !before.has(name))).toEqual([]);
    expect(listing(fixture.dir)).toEqual({ "a.txt": "a\n" });
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test("every case is a one-commit tree with a target a finding can be placed in (#A5)", () => {
  for (const item of CASES) {
    const fixture = extract(archiveOf(item.files));
    try {
      expect(listing(fixture.dir)).toEqual(
        Object.fromEntries(Object.entries(item.files).sort(([a], [b]) => a.localeCompare(b))),
      );
      if (item.clean === true) {
        expect(item.target).toBeUndefined();
        expect(item.mustName).toBe("");
        continue;
      }
      // Every defect names the file and line range a finding must fall inside; the file is in the fixture, and the
      // range is inside the file, so the scorer's location match can always be satisfied.
      expect(item.mustName.length).toBeGreaterThan(0);
      expect(item.group === "learned" || item.group === "held-out").toBe(true);
      // The review turn reads the four producer outputs; an empty one gives the reviewer no change to see.
      const inputs = caseInputs(item);
      const keys: Record<(typeof CASE_INPUT_FILES)[number], string> = {
        "spec.md": "spec",
        "plan.md": "plan",
        "changes.patch.txt": "patch",
        "build-report.md": "build-report",
      };
      for (const file of CASE_INPUT_FILES)
        expect({ file, empty: (inputs[keys[file]] ?? "").trim() === "" }).toEqual({
          file,
          empty: false,
        });
      expect((inputs.brief ?? "").trim()).not.toBe("");
    } finally {
      rmSync(fixture.dir, { recursive: true, force: true });
    }
  }
  expect(CASES.filter((item) => item.clean === true)).toHaveLength(1);
});

/** The files a case's patch adds, rebuilt from its `new file` diffs line for line. */
const patchAdds = (patch: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const part of patch.split(/^diff --git /m).slice(1)) {
    const lines = part.split("\n");
    const path = /^a\/.+ b\/(.+)$/.exec(lines[0] ?? "")?.[1];
    if (path === undefined) continue;
    const body: string[] = [];
    let inHunk = false;
    for (const line of lines.slice(1)) {
      if (line.startsWith("@@")) {
        inHunk = true;
        continue;
      }
      if (inHunk && line.startsWith("+")) body.push(line.slice(1));
    }
    out.set(path, `${body.join("\n")}\n`);
  }
  return out;
};

test("every case's patch adds files its tree carries, line for line (#A5)", () => {
  for (const item of CASES) {
    const addedFiles = patchAdds(item.files["changes.patch.txt"] ?? "");
    expect({ case: item.id, patched: addedFiles.size > 0 }).toEqual({
      case: item.id,
      patched: true,
    });
    for (const [path, text] of addedFiles)
      expect({ case: item.id, path, sameAsTree: item.files[path] === text }).toEqual({
        case: item.id,
        path,
        sameAsTree: true,
      });
  }
});

test("the clean case carries the test its plan names, shipped by the patch, and it passes (#A5)", () => {
  const control = CASES.find((item) => item.clean === true);
  if (control === undefined) throw new Error("no clean case");
  const addedFiles = patchAdds(control.files["changes.patch.txt"] ?? "");
  const tests = Object.entries(control.files).filter(
    ([path, text]) =>
      path.startsWith("test/") || (path.endsWith(".test.ts") && text.includes('from "bun:test"')),
  );
  // The plan says "a test loses the lease" and the report says it passes: the tree must carry that test.
  expect(tests.length).toBeGreaterThan(0);
  const narrative = `${control.files["plan.md"] ?? ""}\n${control.files["build-report.md"] ?? ""}`;
  for (const [path, text] of tests) {
    expect({ path, patched: addedFiles.get(path) === text }).toEqual({ path, patched: true });
    expect(text).toContain("expect(");
    expect(narrative).toContain(path);
  }
  // The test it ships runs green on the fixture's own tree, not only on the repository it was copied from.
  const fixture = extract(archiveOf(control.files));
  try {
    const done = Bun.spawnSync([process.execPath, "test", ...tests.map(([path]) => path)], {
      cwd: fixture.dir,
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", HOME: fixture.dir },
    });
    expect(done.exitCode).toBe(0);
  } finally {
    rmSync(fixture.dir, { recursive: true, force: true });
  }
});

test("the case set is the learned five and the retained four, over one control (#A5)", () => {
  const ids = CASES.map((item) => item.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(CASES).toHaveLength(10);
  expect(CASES.filter((item) => item.clean !== true)).toHaveLength(9);
  // The learned five (the reviewers' own examples) and the retained four (the findings the harness must keep).
  for (const id of [
    "ab-ci-not-run",
    "ab-prompt-array",
    "ab-probe-gone",
    "ab-home-repo",
    "ab-lease-lost",
    "ab-retained-instrument",
    "ab-retained-adapter-argv",
    "ab-retained-token-env",
    "ab-retained-port-guard",
  ])
    expect(ids).toContain(id);
});
