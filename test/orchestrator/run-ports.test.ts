import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalForgePort, NotRunCi, readLocalForgeRef } from "@patrolworks/orchestrator";

function repoWithCommit(): { dir: string; head: string } {
  const dir = mkdtempSync(join(tmpdir(), "patrol-runforge-"));
  const git = (args: readonly string[]): string => {
    const done = Bun.spawnSync(["git", "-C", dir, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", HOME: dir },
    });
    if (done.exitCode !== 0) throw new Error(done.stderr.toString());
    return done.stdout.toString().trim();
  };
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "test@example.invalid"]);
  git(["config", "user.name", "test"]);
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(["add", "a.txt"]);
  git(["commit", "-qm", "base"]);
  return { dir, head: git(["rev-parse", "HEAD"]) };
}

test("the local forge port publishes the branch once and is idempotent (#59)", async () => {
  const repo = repoWithCommit();
  const root = mkdtempSync(join(tmpdir(), "patrol-runforge-forge-"));
  const forgeDir = join(root, "forge.git");
  try {
    const port = new LocalForgePort(forgeDir, repo.dir);
    expect(
      await port.publish({
        repo: repo.dir,
        baseSha: repo.head,
        branch: "patrol/c1/build",
        head: repo.head,
      }),
    ).toEqual({
      branch: "patrol/c1/build",
      head: repo.head,
    });
    expect(await readLocalForgeRef(forgeDir, "patrol/c1/build")).toEqual({
      kind: "present",
      sha: repo.head,
    });
    // The second publish sees the ref and takes the lease on the same SHA: still the same branch and head.
    expect(
      await port.publish({
        repo: repo.dir,
        baseSha: repo.head,
        branch: "patrol/c1/build",
        head: repo.head,
      }),
    ).toEqual({
      branch: "patrol/c1/build",
      head: repo.head,
    });
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("a publish the forge refuses is a failure, never a quiet success (#59)", async () => {
  const repo = repoWithCommit();
  const root = mkdtempSync(join(tmpdir(), "patrol-runforge-refuse-"));
  try {
    const port = new LocalForgePort(join(root, "forge.git"), repo.dir);
    // An invalid ref name is refused by the forge before any mutation.
    await expect(
      port.publish({ repo: repo.dir, baseSha: repo.head, branch: "bad..ref", head: repo.head }),
    ).rejects.toThrow();
    // A head the forge cannot find is a failure, never a quiet "published": the ref read succeeds (branch absent) and
    // the publish is what refuses.
    await expect(
      port.publish({
        repo: repo.dir,
        baseSha: repo.head,
        branch: "patrol/c2/build",
        head: "f".repeat(40),
      }),
    ).rejects.toThrow(/did not publish/);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("the ci port of a phase without CI refuses instead of answering a verdict (#59)", async () => {
  const ci = new NotRunCi();
  await expect(ci.verdict({ cardId: "c1", stage: "build", head: null })).rejects.toThrow(
    /no CI port before F4/,
  );
});
