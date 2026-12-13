import { lstat, readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";

export type PrivateFileRead =
  | { kind: "ok"; value: string }
  | { kind: "absent" }
  | { kind: "mode" }
  | { kind: "ancestor" }
  | { kind: "failure" };

type Ancestor = "directory" | "absent" | "failure";

/** A resolving real directory, a confirmed ENOENT, or a failure; a symlink to a directory resolves. */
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
 * One private file (A7, A10): every ancestor is a real resolving directory, the file is a regular non-symlink with
 * mode `0600`, and the value is non-empty after trimming. A broken ancestor is a failure, never "absent"; the value
 * is returned once and never logged.
 */
export async function readPrivateFile(path: string): Promise<PrivateFileRead> {
  if (path.trim() === "" || !path.startsWith("/")) return { kind: "failure" };
  let current = dirname(path);
  for (;;) {
    const state = await ancestor(current);
    if (state === "directory") break;
    if (state === "failure") return { kind: "ancestor" };
    if (state === "absent") {
      const parent = dirname(current);
      if (parent === current) return { kind: "failure" };
      current = parent;
    }
  }
  let info: Awaited<ReturnType<typeof lstat>>;
  try {
    info = await lstat(path);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { kind: "absent" }
      : { kind: "failure" };
  }
  if (!info.isFile()) return { kind: "mode" };
  if ((info.mode & 0o777) !== 0o600) return { kind: "mode" };
  let value: string;
  try {
    value = (await readFile(path, "utf8")).trim();
  } catch {
    return { kind: "failure" };
  }
  return value === "" ? { kind: "mode" } : { kind: "ok", value };
}
