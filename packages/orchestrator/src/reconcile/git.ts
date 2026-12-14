import { checkoutGitEnv } from "@patrolworks/platform";

/** The fixed identity every candidate commit uses; the dates come from the injected clock (C5). */
const NAME = "Patrol";
const EMAIL = "patrol@example.test";

export type CommitInput = {
  repo: string;
  workspace: string;
  branch: string;
  message: string;
  nowMs: number;
  home: string;
};

const run = (
  cwd: string,
  args: readonly string[],
  env: Readonly<Record<string, string>>,
): string => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...env },
  });
  if (done.exitCode !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${done.stderr.toString().trim()}`);
  return done.stdout.toString().trim();
};

/**
 * The loop's git environment: the shared hermetic one (#38) plus the author and committer a commit needs. It is never
 * assembled from scratch, so a change to `checkoutGitEnv` reaches every git child here too (A7).
 */
const gitEnv = (home: string, nowMs: number): Record<string, string> => {
  const date = new Date(nowMs).toISOString();
  return {
    ...checkoutGitEnv(home),
    GIT_AUTHOR_NAME: NAME,
    GIT_AUTHOR_EMAIL: EMAIL,
    GIT_COMMITTER_NAME: NAME,
    GIT_COMMITTER_EMAIL: EMAIL,
    GIT_AUTHOR_DATE: date,
    GIT_COMMITTER_DATE: date,
  };
};

/**
 * Commits the live worktree to a candidate branch in the card repository and returns the head. The worktree is a
 * live handle; the branch and the head are the durable facts the forge and the board carry.
 */
export function commitCandidate(input: CommitInput): { branch: string; head: string } {
  const env = gitEnv(input.home, input.nowMs);
  run(input.workspace, ["add", "-A", "--", ".", ":(exclude).patrol"], env);
  // Nothing to commit is not an error: the branch still points at the base the candidate started from.
  const status = run(input.workspace, ["status", "--porcelain"], env);
  if (status !== "") run(input.workspace, ["commit", "-m", input.message], env);
  const head = run(input.workspace, ["rev-parse", "HEAD"], env);
  run(input.repo, ["branch", "-f", input.branch, head], env);
  return { branch: input.branch, head };
}

/** Reads one committed file at a candidate head, or null when the path is absent. */
export function readAt(
  repo: string,
  head: string,
  path: string,
  home: string,
  nowMs: number,
): Uint8Array | null {
  const done = Bun.spawnSync(["git", "-C", repo, "show", `${head}:${path}`], {
    stdout: "pipe",
    stderr: "pipe",
    env: gitEnv(home, nowMs),
  });
  if (done.exitCode !== 0) return null;
  return new Uint8Array(done.stdout);
}

export const branchName = (cardId: string, stage: string): string => `patrol/${cardId}/${stage}`;

/** The committed head of a producer stage, or null when that stage has not committed. */
export function headOf(
  repo: string,
  cardId: string,
  stage: string,
  home: string,
  nowMs: number,
): string | null {
  const done = Bun.spawnSync(
    ["git", "-C", repo, "rev-parse", "--verify", `refs/heads/${branchName(cardId, stage)}`],
    {
      stdout: "pipe",
      stderr: "pipe",
      env: gitEnv(home, nowMs),
    },
  );
  return done.exitCode === 0 ? done.stdout.toString().trim() : null;
}
