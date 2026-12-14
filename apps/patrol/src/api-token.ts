import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { link, lstat, mkdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { absentAfterAncestors } from "@patrolworks/platform";

/**
 * The API bearer token file (gate M4): at daemon startup `ensureApiToken` creates it once with `O_EXCL` and
 * `0600` under a proven parent (or returns the existing value), and the server factory only ever receives a
 * value that ensure returned. A malformed existing file is a typed refusal and is never overwritten; the CLI
 * side loads strictly, where a missing file stays a typed refusal.
 */

const TOKEN_FORMAT = /^[0-9a-f]{64}$/;

export type ApiTokenLoad =
  | { kind: "ok"; token: string }
  | { kind: "missing" }
  | { kind: "malformed" }
  | { kind: "failure" };

export type ApiTokenEnsure =
  | { kind: "ok"; token: string; created: boolean }
  | { kind: "malformed" }
  | { kind: "failure" };

function stripOneTrailingNewline(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  if (text.endsWith("\n")) return text.slice(0, -1);
  return text;
}

/**
 * Reads and validates the token file. `missing` is returned only when the absence is ancestor-proven (the first
 * existing ancestor is a real directory, A6); a dangling link, a non-file or an unreadable file is `failure`.
 * Anything that is not exactly one 64-char lowercase hex token (one trailing newline tolerated) is `malformed`.
 */
export async function loadApiToken(path: string): Promise<ApiTokenLoad> {
  if (path.trim() === "") return { kind: "failure" };
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { kind: "failure" };
    const state = await absentAfterAncestors(path);
    return state.kind === "absent" ? { kind: "missing" } : { kind: "failure" };
  }
  try {
    const info = await stat(path);
    if (!info.isFile()) return { kind: "failure" };
    const text = stripOneTrailingNewline(await readFile(path, "utf8"));
    return TOKEN_FORMAT.test(text) ? { kind: "ok", token: text } : { kind: "malformed" };
  } catch {
    return { kind: "failure" };
  }
}

/**
 * Returns the existing token, or creates it exactly once. The create is atomic (audit #44): the full token is
 * written to a unique temporary file in the same directory, then `link(2)` publishes it — the target appears
 * complete in one syscall or not at all, so a concurrent loser can never re-read a created-but-empty file as
 * malformed. `link` failing with `EEXIST` means a concurrent first start won; the loser re-reads the winner's
 * (complete) token. A malformed existing file is never overwritten.
 */
export async function ensureApiToken(path: string): Promise<ApiTokenEnsure> {
  const loaded = await loadApiToken(path);
  if (loaded.kind === "ok") return { kind: "ok", token: loaded.token, created: false };
  if (loaded.kind !== "missing") return { kind: loaded.kind };
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  } catch {
    return { kind: "failure" };
  }
  const token = randomBytes(32).toString("hex");
  const tempPath = join(dirname(path), `.api-token.create-${randomBytes(16).toString("hex")}`);
  let result: ApiTokenEnsure | null = null;
  let tempOurs = false;
  try {
    await writeFile(tempPath, `${token}\n`, { flag: "wx", mode: 0o600 });
    tempOurs = true;
  } catch (error) {
    result = { kind: "failure" };
    // A write that failed after creating the temp (e.g. ENOSPC) leaves a partial file behind: it is
    // ours to remove below. An EEXIST collision is somebody else's temp — never unlink that.
    tempOurs = (error as NodeJS.ErrnoException).code !== "EEXIST";
  }
  if (result === null) {
    try {
      await link(tempPath, path);
      result = { kind: "ok", token, created: true };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        result = { kind: "failure" };
      } else {
        const winner = await loadApiToken(path);
        if (winner.kind === "ok") result = { kind: "ok", token: winner.token, created: false };
        // "missing" here means the winner vanished between the race and the re-read: a failure to converge, not an absence to act on.
        else result = { kind: winner.kind === "missing" ? "failure" : winner.kind };
      }
    }
  }
  // Cleanup is part of the result (audit #46): a temp we cannot remove fails the ensure instead of being
  // swallowed — the caller must not believe a clean, converged create happened around a leftover.
  if (tempOurs) {
    try {
      await unlink(tempPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") result = { kind: "failure" };
    }
  }
  return result ?? { kind: "failure" };
}

/** Constant-time token comparison over fixed-length digests: neither length nor content leaks through timing. */
export function tokenMatches(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
