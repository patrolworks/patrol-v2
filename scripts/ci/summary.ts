/**
 * The CI summary, and the smoke of the summary itself (T7, the T7 defect in PR #9).
 *
 * Renders the check job's Markdown summary and asserts its own output: the Bun version must be non-empty, so a
 * capture that discards the command's stdout (`bun --version >/dev/null`) fails the job instead of printing
 * "- Bun: ``". The version is read with `bun -v 2>/dev/null`; an empty or failed read is a failure with its
 * diagnostic, never an empty field.
 *
 * Reads COMMIT, PASS and FAIL from the environment; writes the summary to stdout.
 *
 * Usage: bun scripts/ci/summary.ts >> "$GITHUB_STEP_SUMMARY"
 */

import { spawnSync } from "node:child_process";
import { env, exit } from "node:process";

const BUN = "bun";
const LINE = /^- Bun: `(?<version>[^`]*)`$/;

/** The Bun version from stdout only: stderr is discarded and stdout is never redirected. */
export function bunVersion(command = BUN): { version: string; error: string | null } {
  const result = spawnSync(command, ["-v"], { encoding: "utf8" });
  if (result.error !== undefined && result.error !== null)
    return { version: "", error: `${command} -v could not run: ${result.error.message}` };
  if (result.status !== 0)
    return { version: "", error: `${command} -v exited ${result.status ?? "on a signal"}` };
  const version = (result.stdout ?? "").trim();
  if (version === "") return { version, error: `${command} -v printed nothing on stdout` };
  return { version, error: null };
}

/** The summary text, validated: the Bun line must carry a non-empty version. */
export function summary(input: { commit: string; version: string; pass: string; fail: string }): {
  text: string;
  errors: string[];
} {
  const text = [
    "### Patrol check",
    "",
    `- Commit: \`${input.commit}\``,
    `- Bun: \`${input.version}\``,
    `- Tests: ${input.pass} pass, ${input.fail} fail`,
    "",
  ].join("\n");
  const errors: string[] = [];
  if (input.commit === "") errors.push("summary: the summary has an empty commit");
  const line = text.split("\n").find((candidate) => candidate.startsWith("- Bun: "));
  const version = line === undefined ? "" : (LINE.exec(line)?.groups?.version ?? "");
  if (version === "")
    errors.push("summary: the summary has an empty Bun version; capture the command's stdout");
  return { text, errors };
}

function main(): number {
  const { version, error } = bunVersion();
  const rendered = summary({
    commit: env.COMMIT ?? "",
    version,
    pass: env.PASS ?? "0",
    fail: env.FAIL ?? "0",
  });
  // The summary is the step summary (stdout); a diagnostic belongs in the job log (stderr), never in the summary.
  if (error !== null) console.error(`summary: ${error}`);
  for (const problem of rendered.errors) console.error(problem);
  if (error !== null || rendered.errors.length > 0) return 1;
  process.stdout.write(rendered.text);
  return 0;
}

if (import.meta.main) exit(main());
