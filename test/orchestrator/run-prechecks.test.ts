import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPreChecks } from "@patrolworks/orchestrator";
import { recordOptIn, revokeOptIn } from "@patrolworks/platform";

function checkout(): { dir: string; root: string } {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "patrol-precheck-")));
  const git = (args: readonly string[]): string => {
    const done = Bun.spawnSync(["git", "-C", dir, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", HOME: dir },
    });
    if (done.exitCode !== 0) throw new Error(done.stderr.toString());
    return done.stdout.toString().trim();
  };
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.test"]);
  git(["config", "user.name", "test"]);
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(["add", "a.txt"]);
  git(["commit", "-m", "base"]);
  mkdirSync(join(dir, "nested"), { recursive: true });
  return { dir, root: git(["rev-list", "--max-parents=0", "HEAD"]) };
}

test("a run needs a checkout, a valid trust file, the opt-in for this root and no remotes (#59)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-precheck-home-"));
  const repo = checkout();
  try {
    // Not a checkout at all.
    expect(await runPreChecks({ home, repo: home })).toMatchObject({ code: "not-a-checkout" });

    // A checkout without a trust file, then with a record for another repository.
    expect(await runPreChecks({ home, repo: repo.dir })).toMatchObject({ code: "no-opt-in" });
    const other = checkout();
    try {
      recordOptIn(home, other.dir, other.root);
      expect(await runPreChecks({ home, repo: repo.dir })).toMatchObject({ code: "no-opt-in" });
    } finally {
      rmSync(other.dir, { recursive: true, force: true });
    }

    // The record for this path at a wrong root is not this checkout's opt-in.
    recordOptIn(home, repo.dir, "a".repeat(40));
    expect(await runPreChecks({ home, repo: repo.dir })).toMatchObject({ code: "no-opt-in" });

    // The right root: proven, from a subdirectory too.
    recordOptIn(home, repo.dir, repo.root);
    expect(await runPreChecks({ home, repo: join(repo.dir, "nested") })).toEqual({
      ok: true,
      repo: repo.dir,
      root: repo.root,
    });

    // The precheck's git runs under the hermetic environment: a `.gitconfig` committed at the repository root is
    // fatal to raw git with `HOME` set to the repository, and must not touch the run's own lookup.
    writeFileSync(join(repo.dir, ".gitconfig"), "this is not a config line\n");
    expect(await runPreChecks({ home, repo: repo.dir })).toMatchObject({
      ok: true,
      root: repo.root,
    });
    const asRepoHome = Bun.spawnSync(["git", "-C", repo.dir, "remote"], {
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", HOME: repo.dir },
    });
    expect(asRepoHome.exitCode).not.toBe(0);
    rmSync(join(repo.dir, ".gitconfig"));

    // A remote is refused: an F1 run publishes only to the local forge.
    Bun.spawnSync(
      ["git", "-C", repo.dir, "remote", "add", "origin", "https://example.invalid/repo.git"],
      {
        stdout: "pipe",
        stderr: "pipe",
        env: { PATH: process.env.PATH ?? "", HOME: repo.dir },
      },
    );
    expect(await runPreChecks({ home, repo: repo.dir })).toMatchObject({ code: "remotes" });

    // And an invalid trust file is refused, never read as an empty list.
    writeFileSync(join(home, ".config/patrol/trust.json"), "{not json", { mode: 0o600 });
    expect(await runPreChecks({ home, repo: repo.dir })).toMatchObject({ code: "invalid-trust" });

    // Revoking closes the run again.
    rmSync(join(home, ".config/patrol/trust.json"));
    recordOptIn(home, repo.dir, repo.root);
    expect((await revokeOptIn(home, repo.dir)).kind).toBe("revoked");
    expect(await runPreChecks({ home, repo: repo.dir })).toMatchObject({ code: "no-opt-in" });
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});
