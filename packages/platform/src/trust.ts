import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { absentAfterAncestors, patrolConfigDir } from "./secrets.ts";
import { UNIT_PATH } from "./unit.ts";

/** What the operator opted into: one canonical repository path and its root commit (M7). */
export type OptInRecord = { path: string; root: string };

export type TrustRead =
  | { kind: "ok"; records: readonly OptInRecord[] }
  | { kind: "absent" }
  | { kind: "invalid"; reason: string };

const VERSION = 1;
const ROOT = /^[0-9a-f]{40}$/;
const RECORD_KEYS = new Set(["path", "root"]);

export function trustPath(home: string): string {
  return join(patrolConfigDir(home), "trust.json");
}

/** The canonical repository path used in the record; a repository moved to the same path is a different one. */
export function canonicalRepo(path: string): string {
  return realpathSync(resolve(path));
}

const closed = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key)) && keys.every((key) => key in value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parse(text: string): TrustRead {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { kind: "invalid", reason: "trust.json is not JSON" };
  }
  if (!isRecord(raw) || !closed(raw, ["version", "records"]))
    return { kind: "invalid", reason: "trust.json must contain exactly version and records" };
  if (raw.version !== VERSION)
    return { kind: "invalid", reason: `trust.json version must be ${VERSION}` };
  if (!Array.isArray(raw.records)) return { kind: "invalid", reason: "records must be an array" };
  const records: OptInRecord[] = [];
  for (const item of raw.records) {
    if (!isRecord(item) || !closed(item, [...RECORD_KEYS]))
      return { kind: "invalid", reason: "a record must contain exactly path and root" };
    if (typeof item.path !== "string" || !item.path.startsWith("/"))
      return { kind: "invalid", reason: "a record path must be absolute" };
    if (typeof item.root !== "string" || !ROOT.test(item.root))
      return { kind: "invalid", reason: "a record root must be a 40-hex commit" };
    records.push({ path: item.path, root: item.root });
  }
  return { kind: "ok", records };
}

/**
 * Reads the operator's trust file with the ancestor proof (A6): a missing file under a real directory is `absent`;
 * a dangling link, a wrong mode or a malformed shape is `invalid`, never an empty trust list.
 */
export async function readTrust(home: string): Promise<TrustRead> {
  if (home.trim() === "") return { kind: "invalid", reason: "HOME is not set" };
  const path = trustPath(home);
  try {
    lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      return { kind: "invalid", reason: "trust.json cannot be read" };
    const state = await absentAfterAncestors(path);
    return state.kind === "absent"
      ? { kind: "absent" }
      : { kind: "invalid", reason: "trust.json has a broken ancestor" };
  }
  try {
    const info = statSync(path);
    if (!info.isFile()) return { kind: "invalid", reason: "trust.json is not a file" };
    if ((info.mode & 0o777) !== 0o600)
      return { kind: "invalid", reason: "trust.json must be 0600" };
    return parse(readFileSync(path, "utf8"));
  } catch {
    return { kind: "invalid", reason: "trust.json cannot be read" };
  }
}

/** Records one opt-in with a canonical path and its root commit; the whole file is replaced atomically. */
export function recordOptIn(home: string, repoPath: string, root: string): void {
  if (!ROOT.test(root)) throw new Error("the root commit must be a 40-hex commit");
  const canonical = canonicalRepo(repoPath);
  const current = existsSync(trustPath(home)) ? readTrustSync(home) : [];
  const records = current.filter((record) => record.path !== canonical);
  records.push({ path: canonical, root });
  writeTrust(home, records);
}

function readTrustSync(home: string): OptInRecord[] {
  const path = trustPath(home);
  const info = statSync(path);
  if ((info.mode & 0o777) !== 0o600) throw new Error("trust.json must be 0600");
  const parsed = parse(readFileSync(path, "utf8"));
  if (parsed.kind !== "ok") throw new Error(parsed.kind === "invalid" ? parsed.reason : "no trust");
  return [...parsed.records];
}

/** Writes the closed trust file: a 0700 parent, a 0600 file from creation, and an atomic rename. */
export function writeTrust(home: string, records: readonly OptInRecord[]): void {
  const path = trustPath(home);
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  chmodSync(dirname(path), 0o700);
  const body = `${JSON.stringify({ version: VERSION, records }, null, 2)}\n`;
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  const previous = process.umask(0o077);
  try {
    writeFileSync(temporary, body, { mode: 0o600, flag: "wx" });
    renameSync(temporary, path);
  } finally {
    process.umask(previous);
  }
  chmodSync(path, 0o600);
}

/** The matching opt-in for a repository, by canonical path and, when given, root commit. */
export function optInFor(
  records: readonly OptInRecord[],
  repoPath: string,
  root?: string,
): OptInRecord | null {
  const canonical = canonicalRepo(repoPath);
  return (
    records.find(
      (record) => record.path === canonical && (root === undefined || record.root === root),
    ) ?? null
  );
}

/** The checkout that holds a directory: its top level and its root commit. */
export type Checkout = { topLevel: string; root: string };

/**
 * The environment every checkout lookup runs under: the operator's `HOME` (never the inspected path, whose committed
 * `.gitconfig` would otherwise be read as the global one), no global config at all, and no system config. A
 * repository being inspected cannot steer the command that inspects it (A7, T14).
 */
export function checkoutGitEnv(home: string): Record<string, string> {
  return {
    PATH: UNIT_PATH,
    HOME: home,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
}

/**
 * The checkout containing `path` — its top level, so a subdirectory is the same checkout — and its root commit, or
 * null when `path` is not inside a git repository or the root is ambiguous (a multi-root history). The failure
 * carries no path, so a diagnostic never prints one.
 */
export function checkoutOf(path: string, home: string): Checkout | null {
  const git = (at: string, args: readonly string[]) =>
    Bun.spawnSync(["git", "-C", at, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: checkoutGitEnv(home),
    });
  const top = git(path, ["rev-parse", "--show-toplevel"]);
  if (top.exitCode !== 0) return null;
  const topLevel = top.stdout.toString().trim();
  if (topLevel === "") return null;
  const found = git(topLevel, ["rev-list", "--max-parents=0", "HEAD"]);
  if (found.exitCode !== 0) return null;
  const root = found.stdout.toString().trim();
  return ROOT.test(root) ? { topLevel, root } : null;
}

export type RevokeResult =
  | { kind: "revoked"; remaining: number }
  | { kind: "not-recorded" }
  | { kind: "absent" }
  | { kind: "invalid"; reason: string };

/**
 * Removes the operator's opt-in for one checkout (F1d-real, #59 point 9). The declared semantics:
 *
 * - a trust file that is invalid is a refusal and the file is left byte for byte as it was, never rewritten;
 * - an absent file, or no record for this path, is `not-recorded`/`absent`, also with zero effect;
 * - the record for this path is removed whatever its root, so a repository moved back to the same path cannot keep a
 *   stale root alive; the remaining records are written atomically and `0600`, and the last removal leaves
 *   `records: []` rather than deleting the file (an empty list is a state the doctor reads as `no`).
 */
export async function revokeOptIn(home: string, repoPath: string): Promise<RevokeResult> {
  const read = await readTrust(home);
  if (read.kind === "invalid") return { kind: "invalid", reason: read.reason };
  if (read.kind === "absent") return { kind: "absent" };
  const canonical = canonicalRepo(repoPath);
  const remaining = read.records.filter((record) => record.path !== canonical);
  if (remaining.length === read.records.length) return { kind: "not-recorded" };
  writeTrust(home, remaining);
  return { kind: "revoked", remaining: remaining.length };
}

/**
 * Resolves a revision to the 40-hex commit it names, under the same fixed git environment as the checkout lookup. Used
 * wherever the product has to turn `HEAD` or a short name into the SHA an evidence file and the loop demand.
 */
export function resolveCommit(path: string, rev: string, home: string): string | null {
  const done = Bun.spawnSync(["git", "-C", path, "rev-parse", "--verify", `${rev}^{commit}`], {
    stdout: "pipe",
    stderr: "pipe",
    env: checkoutGitEnv(home),
  });
  if (done.exitCode !== 0) return null;
  const sha = done.stdout.toString().trim();
  return ROOT.test(sha) ? sha : null;
}
