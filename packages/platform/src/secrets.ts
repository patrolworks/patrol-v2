import { lstat, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";

export type SecretRead =
  | { kind: "absent" }
  | { kind: "values"; values: readonly string[] }
  | { kind: "failure" };

export interface SecretSource {
  read(): Promise<SecretRead>;
}

const KEY = /^[A-Za-z_][A-Za-z0-9_]*$/;

type Ancestor = "directory" | "absent" | "failure";

/** The state of one path component: a resolving directory, a confirmed ENOENT, or anything else. */
async function ancestor(path: string): Promise<Ancestor> {
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) {
      try {
        return (await stat(path)).isDirectory() ? "directory" : "failure";
      } catch {
        return "failure";
      }
    }
    return info.isDirectory() ? "directory" : "failure";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "absent" : "failure";
  }
}

/**
 * An absent file is confirmed only by walking up to the first ancestor that exists: that ancestor has to be a real
 * resolving directory. A broken link, a non-directory or any other error closes the source.
 */
export async function absentAfterAncestors(file: string): Promise<SecretRead> {
  let current = dirname(file);
  for (;;) {
    const state = await ancestor(current);
    if (state === "directory") return { kind: "absent" };
    if (state === "failure") return { kind: "failure" };
    const parent = dirname(current);
    if (parent === current) return { kind: "failure" };
    current = parent;
  }
}

/** The one construction of the Patrol configuration directory: `<home>/.config/patrol`. */
export function patrolConfigDir(home: string): string {
  return join(home, ".config/patrol");
}

/**
 * The operator's secrets file, `<home>/.config/patrol/secrets.env`: one `KEY=value` per line, blank lines and `#`
 * comments ignored. A confirmed ENOENT of the file or an absent directory is an empty valid list; every other
 * failure is closed. A dangling link anywhere on the path is a failure, never an absent file.
 */
export class FileSecretSource implements SecretSource {
  constructor(private readonly home: string) {}

  async read(): Promise<SecretRead> {
    if (this.home.trim() === "") return { kind: "failure" };
    if ((await ancestor(this.home)) !== "directory") return { kind: "failure" };
    const file = join(patrolConfigDir(this.home), "secrets.env");
    try {
      await lstat(file);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT"
        ? absentAfterAncestors(file)
        : { kind: "failure" };
    }
    try {
      const info = await stat(file);
      if (!info.isFile()) return { kind: "failure" };
    } catch {
      return { kind: "failure" };
    }
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch {
      return { kind: "failure" };
    }
    const values: string[] = [];
    const seen = new Set<string>();
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line === "" || line.startsWith("#")) continue;
      const equals = line.indexOf("=");
      if (equals <= 0) return { kind: "failure" };
      const key = line.slice(0, equals);
      if (!KEY.test(key) || seen.has(key)) return { kind: "failure" };
      seen.add(key);
      values.push(line.slice(equals + 1));
    }
    return { kind: "values", values };
  }
}

export type KeyedSecretRead =
  | { kind: "absent" }
  | { kind: "value"; value: string }
  | { kind: "failure" };

/**
 * Reads one `KEY=value` from a secret file, with the same ancestor discipline as {@link FileSecretSource}: a
 * confirmed absence is `absent`; a dangling link, a non-file or an unreadable file is `failure`, never `absent`
 * (A6). This is the one path module secret files are read through.
 */
export async function readKeyedSecret(file: string, key: string): Promise<KeyedSecretRead> {
  try {
    await lstat(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { kind: "failure" };
    const state = await absentAfterAncestors(file);
    return state.kind === "absent" ? { kind: "absent" } : { kind: "failure" };
  }
  try {
    const info = await stat(file);
    if (!info.isFile()) return { kind: "failure" };
    const text = await readFile(file, "utf8");
    const line = text.split(/\r?\n/).find((candidate) => candidate.startsWith(`${key}=`));
    const value = line?.slice(key.length + 1).trim() ?? "";
    return value === "" ? { kind: "failure" } : { kind: "value", value };
  } catch {
    return { kind: "failure" };
  }
}

export type SecretFileState =
  | { path: string; state: "present"; mode: number }
  | { path: string; state: "absent" | "failure" };

/** Existence and mode of one secret file, with the same ancestor discipline: broken ancestors are `failure`. */
export async function secretFileState(path: string): Promise<SecretFileState> {
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { path, state: "failure" };
    const state = await absentAfterAncestors(path);
    return { path, state: state.kind === "absent" ? "absent" : "failure" };
  }
  try {
    const info = await stat(path);
    return info.isFile()
      ? { path, state: "present", mode: info.mode & 0o777 }
      : { path, state: "failure" };
  } catch {
    return { path, state: "failure" };
  }
}
