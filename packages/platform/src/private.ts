import { constants } from "node:fs";
import { lstat, open, stat } from "node:fs/promises";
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
  // One open with O_NOFOLLOW proves and reads the same object: fstat on the descriptor, then read from it (R2).
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" ? { kind: "absent" } : { kind: "mode" };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { kind: "mode" };
    if ((info.mode & 0o777) !== 0o600) return { kind: "mode" };
    const value = (await handle.readFile("utf8")).trim();
    if (value === "") return { kind: "mode" };
    return { kind: "ok", value };
  } catch {
    return { kind: "failure" };
  } finally {
    await handle.close();
  }
}
