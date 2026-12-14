import { checkoutOf, optInFor, readTrust, UNIT_PATH } from "@patrolworks/platform";

/** What a run needs proven before it touches a card, a worktree or a forge (F1d-real, #59). */
export type RunPrecheck =
  | { ok: true; repo: string; root: string }
  | {
      ok: false;
      code: "not-a-checkout" | "invalid-trust" | "no-opt-in" | "remotes";
      reason: string;
    };

/** The run's own git: never the operator's global or system configuration, and no prompt (A7, #38). */
const RUN_GIT_ENV = (repo: string): Record<string, string> => ({
  PATH: UNIT_PATH,
  HOME: repo,
  GIT_TERMINAL_PROMPT: "0",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
});

function remotes(repo: string): number | null {
  const env = RUN_GIT_ENV(repo);
  const done = Bun.spawnSync(["git", "-C", repo, "remote"], {
    stdout: "pipe",
    stderr: "pipe",
    env,
  });
  if (done.exitCode !== 0) return null;
  return done.stdout
    .toString()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "").length;
}

/**
 * The pre-checks of a real run, in order, each a typed refusal with zero effect:
 *
 * 1. the target is a git checkout (its top level and root commit resolve);
 * 2. the operator's trust file is readable and valid (never an empty list);
 * 3. the opt-in names this checkout's canonical path **and** its root commit, so a moved or re-created repository does
 *    not inherit an old record;
 * 4. the repository has **no remotes**: an F1 run publishes only to the local forge, so a remote would be a second
 *    destination nobody named.
 *
 * The reason never carries a path (T14): the operator knows which directory they named.
 */
export async function runPreChecks(input: { home: string; repo: string }): Promise<RunPrecheck> {
  const checkout = checkoutOf(input.repo, input.home);
  if (checkout === null)
    return { ok: false, code: "not-a-checkout", reason: "not a git repository (no top level)" };
  const trust = await readTrust(input.home);
  if (trust.kind === "invalid")
    return { ok: false, code: "invalid-trust", reason: `trust record invalid: ${trust.reason}` };
  if (trust.kind === "absent" || optInFor(trust.records, checkout.topLevel, checkout.root) === null)
    return { ok: false, code: "no-opt-in", reason: "no opt-in record for this checkout and root" };
  const count = remotes(checkout.topLevel);
  if (count === null)
    return { ok: false, code: "not-a-checkout", reason: "the repository cannot be read" };
  if (count > 0)
    return {
      ok: false,
      code: "remotes",
      reason: `the repository has ${count} remote${count === 1 ? "" : "s"}; a run publishes only to the local forge`,
    };
  return { ok: true, repo: checkout.topLevel, root: checkout.root };
}
