import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

/**
 * A one-commit repository, built with `git archive` (A5, the A/B harness).
 *
 * The fixture is a **tar stream of one tree**, extracted into a directory: it has no `.git`, no reflog and no other
 * branch, so a run inside it can never read the fix out of `git log --all`. A worktree is the shape this replaces
 * precisely because it shares the object database of the repository that created it — the defect the harness exists to
 * prevent.
 */
export type Fixture = { dir: string; files: readonly string[] };

const git = (cwd: string, args: readonly string[]): Buffer => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], { stdout: "pipe", stderr: "pipe" });
  if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr.toString()}`);
  return Buffer.from(done.stdout);
};

/** Writes the files into a scratch repository, commits them once, and answers the tree as an archive. */
export function archiveOf(files: Readonly<Record<string, string>>, message = "fixture"): Buffer {
  const repo = mkdtempSync(join(tmpdir(), "patrol-ab-archive-"));
  try {
    git(repo, ["init", "-q", "-b", "main"]);
    git(repo, ["config", "user.email", "fixture@example.invalid"]);
    git(repo, ["config", "user.name", "fixture"]);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-qm", message]);
    return git(repo, ["archive", "--format=tar", "HEAD"]);
  } finally {
    // The scratch repository is the fixture's *source*, never its output: it goes, and only the archive survives.
    rmSync(repo, { recursive: true, force: true });
  }
}

/** Extracts an archive into a fresh directory: one tree, no history. */
export function extract(archive: Buffer, prefix = "patrol-ab-fixture-"): Fixture {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const done = Bun.spawnSync(["tar", "-xf", "-", "-C", dir], {
    stdin: new Uint8Array(archive),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (done.exitCode !== 0) throw new Error(`tar: ${done.stderr.toString()}`);
  return { dir, files: Object.keys(listing(dir)).sort() };
}

/** Every file of a fixture, relative and sorted, so a case can name what it expects to find. */
export function listing(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else out[relative(dir, path)] = readFileSync(path, "utf8");
    }
  };
  walk(dir);
  return out;
}
