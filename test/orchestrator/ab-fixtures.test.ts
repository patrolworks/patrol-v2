import { expect, test } from "bun:test";
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { CASES, RETAINED } from "../support/ab/cases.ts";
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

test("every case is a one-commit tree, and the control is the only one without a defect to name (#A5)", () => {
  for (const item of CASES) {
    const fixture = extract(archiveOf(item.files));
    try {
      expect(listing(fixture.dir)).toEqual(
        Object.fromEntries(Object.entries(item.files).sort(([a], [b]) => a.localeCompare(b))),
      );
      // The control names nothing to find; every other case names the line or property a reviewer must cite.
      expect(item.control === true ? item.mustName === "" : item.mustName.length > 0).toBe(true);
    } finally {
      rmSync(fixture.dir, { recursive: true, force: true });
    }
  }
  expect(CASES.filter((item) => item.control === true)).toHaveLength(1);
  expect(CASES.filter((item) => item.control !== true)).toHaveLength(5);
});

test("the retained findings are grouped by mechanism, never listed as cases (#A5)", () => {
  const ids = new Set(CASES.map((item) => item.id));
  expect(ids.size).toBe(CASES.length);
  expect(RETAINED.length).toBeGreaterThan(0);
  const retainedText = RETAINED.flatMap((group) => group.items).join(" ");
  // A retained item that reappears as a case would be the harness re-litigating a decision the reviewers made.
  expect(CASES.every((item) => !retainedText.includes(item.id))).toBe(true);
  expect(RETAINED.every((group) => group.group.length > 0)).toBe(true);
});
