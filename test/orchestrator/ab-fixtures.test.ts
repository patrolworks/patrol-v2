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
      if (item.control === true) {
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
  expect(CASES.filter((item) => item.control === true)).toHaveLength(1);
});

test("the case set is the learned five and the retained four, over one control (#A5)", () => {
  const ids = CASES.map((item) => item.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(CASES).toHaveLength(10);
  expect(CASES.filter((item) => item.control !== true)).toHaveLength(9);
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
