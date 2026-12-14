import { checkoutGitEnv, checkoutOf, optInFor, readTrust } from "@patrolworks/platform";

/** What a run needs proven before it touches a card, a worktree or a forge (F1d-real, #59). */
export type RunPrecheck =
  | { ok: true; repo: string; root: string }
  | {
      ok: false;
      code: "not-a-checkout" | "invalid-trust" | "no-opt-in" | "remotes";
      reason: string;
    };

function remotes(repo: string, home: string): number | null {
  // The same declared environment the checkout lookup uses (#38): never the inspected repository's home, no global
  // or system configuration, no prompt.
  const env = checkoutGitEnv(home);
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
 * 4. the repository has **no remotes**: a guard, not a sandbox — it keeps an F1 run from publishing somewhere other
 *    than the local forge, so a remote would be a second destination nobody named. It proves nothing about what the
 *    turn itself does inside the worktree; that is the runtime's isolation, which F1 declares as `local-trusted`.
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
  const count = remotes(checkout.topLevel, input.home);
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
