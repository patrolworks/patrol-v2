import { execFile } from "node:child_process";
import { checkoutGitEnv } from "@patrolworks/platform";

/**
 * The local Git forge (F1d): a bare repository on disk that a run publishes its branch to. Every publish is one
 * conditional push — `git push --force-with-lease=refs/heads/<branch>:<expected>` — decided on state read from
 * the forge itself, never on error text: a stale expectation is a typed `conflict` naming the current SHA, an
 * empty expectation creates only, and the same SHA is a no-op success. There is no read-then-push window in
 * which a different writer slips between the check and the push: the lease makes the push itself conditional.
 */

export type LocalForgeRef =
  | { kind: "present"; sha: string }
  | { kind: "absent" }
  | { kind: "failure" };

export type PublishResult =
  | { kind: "published"; sha: string }
  | { kind: "conflict"; currentSha: string | null }
  | { kind: "refused"; reason: "invalid-branch" | "invalid-sha" }
  | { kind: "failure" };

export type InitForgeResult = { kind: "ok"; path: string } | { kind: "failure" };

const SHA_FORMAT = /^[0-9a-f]{40}$/;

interface GitResult {
  code: number;
  stdout: string;
}

/**
 * Every forge git call runs under an explicit environment (audit #49, A4/A9): nothing is inherited from the
 * operator's process — no `GIT_DIR`/`GIT_WORK_TREE` redirection, no `GIT_CONFIG_*` steering, no exported
 * token or `HOME` config. The environment is exactly `checkoutGitEnv(home)`; `home` defaults to empty, which
 * the explicit `GIT_CONFIG_GLOBAL=/dev/null` + `GIT_CONFIG_NOSYSTEM=1` make safe (no config is read at all).
 */
function runGit(args: readonly string[], env: Record<string, string>): Promise<GitResult> {
  return new Promise((resolveRun) => {
    execFile("git", [...args], { encoding: "utf8", env }, (error, stdout) => {
      if (error === null) {
        resolveRun({ code: 0, stdout });
        return;
      }
      const code = typeof error.code === "number" ? error.code : -1;
      resolveRun({ code, stdout: typeof stdout === "string" ? stdout : "" });
    });
  });
}

async function branchIsValid(branch: string, env: Record<string, string>): Promise<boolean> {
  if (branch === "") return false;
  const result = await runGit(["check-ref-format", `refs/heads/${branch}`], env);
  return result.code === 0;
}

export async function initLocalForge(dir: string, home = ""): Promise<InitForgeResult> {
  if (dir === "") return { kind: "failure" };
  const result = await runGit(["init", "--bare", dir], checkoutGitEnv(home));
  return result.code === 0 ? { kind: "ok", path: dir } : { kind: "failure" };
}

export async function readLocalForgeRef(
  forgeDir: string,
  branch: string,
  home = "",
): Promise<LocalForgeRef> {
  const env = checkoutGitEnv(home);
  if (!(await branchIsValid(branch, env))) return { kind: "failure" };
  // `rev-parse --verify -q` separates the three states by exit code alone: 0 present (SHA on stdout),
  // 1 absent (quiet), anything else failure. `show-ref --verify` exits 128 for a missing ref, which
  // would merge "absent" into "failure" unless stderr text were parsed — deciding on text is class 4.
  const result = await runGit(
    ["-C", forgeDir, "rev-parse", "--verify", "-q", `refs/heads/${branch}`],
    env,
  );
  if (result.code === 1) return { kind: "absent" };
  if (result.code !== 0) return { kind: "failure" };
  const sha = result.stdout.trim();
  return SHA_FORMAT.test(sha) ? { kind: "present", sha } : { kind: "failure" };
}

export interface PublishOptions {
  forgeDir: string;
  workDir: string;
  sha: string;
  branch: string;
  expectedSha: string | null;
  /** HOME for the explicit git environment; defaults to empty (no config is read either way). */
  home?: string;
}

export async function publishToLocalForge(options: PublishOptions): Promise<PublishResult> {
  const { forgeDir, workDir, sha, branch, expectedSha } = options;
  const home = options.home ?? "";
  const env = checkoutGitEnv(home);
  if (!(await branchIsValid(branch, env))) return { kind: "refused", reason: "invalid-branch" };
  if (!SHA_FORMAT.test(sha) || (expectedSha !== null && !SHA_FORMAT.test(expectedSha))) {
    return { kind: "refused", reason: "invalid-sha" };
  }
  const current = await readLocalForgeRef(forgeDir, branch, home);
  if (current.kind === "failure") return { kind: "failure" };
  const currentSha = current.kind === "present" ? current.sha : null;
  if (expectedSha === null) {
    if (currentSha !== null) return { kind: "conflict", currentSha };
  } else if (currentSha !== expectedSha) {
    return { kind: "conflict", currentSha };
  }
  if (currentSha === sha) return { kind: "published", sha };
  const lease = `--force-with-lease=refs/heads/${branch}:${expectedSha ?? ""}`;
  const pushed = await runGit(
    ["-C", workDir, "push", forgeDir, `${sha}:refs/heads/${branch}`, lease],
    env,
  );
  if (pushed.code === 0) return { kind: "published", sha };
  // A raced writer may have made the push fail after a successful publish of this same SHA; decide on the
  // forge's state, not on the push's error text.
  const after = await readLocalForgeRef(forgeDir, branch, home);
  return after.kind === "present" && after.sha === sha
    ? { kind: "published", sha }
    : { kind: "failure" };
}
