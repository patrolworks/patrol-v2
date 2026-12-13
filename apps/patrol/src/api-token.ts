import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { lstat, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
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
 * Returns the existing token, or creates it exactly once: `O_EXCL` with `0600` under a parent chain whose first
 * existing ancestor is proven a directory. A malformed existing file is never overwritten. A lost create race
 * re-reads the winner's token, so concurrent first starts converge on one value.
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
  try {
    await writeFile(path, `${token}\n`, { flag: "wx", mode: 0o600 });
    return { kind: "ok", token, created: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") return { kind: "failure" };
    const winner = await loadApiToken(path);
    if (winner.kind === "ok") return { kind: "ok", token: winner.token, created: false };
    // "missing" here means the winner vanished between the race and the re-read: a failure to converge, not an absence to act on.
    return { kind: winner.kind === "missing" ? "failure" : winner.kind };
  }
}

/** Constant-time token comparison over fixed-length digests: neither length nor content leaks through timing. */
export function tokenMatches(presented: string, expected: string): boolean {
  const a = createHash("sha256").update(presented).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}
