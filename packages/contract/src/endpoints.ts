import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, stat, unlink } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { z } from "zod";

export const endpointSchema = z.strictObject({
  kind: z.enum(["harness", "forge", "store", "telemetry", "memory", "context", "persona"]),
  name: z.string().regex(/^[a-z0-9][a-z0-9._-]*$/),
  provider: z.string().regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/),
  major: z.int().min(0),
  url: z
    .string()
    .url()
    .refine((value) => {
      const parsed = new URL(value);
      return parsed.username === "" && parsed.password === "";
    }, "an endpoint URL carries no embedded credentials"),
});
export const endpointFileSchema = z.strictObject({
  version: z.literal(1),
  endpoints: z.array(endpointSchema),
});
export type Endpoint = z.infer<typeof endpointSchema>;
export type EndpointFile = z.infer<typeof endpointFileSchema>;

export type EndpointWrite = { kind: "ok" } | { kind: "invalid"; errors: string[] };
export type EndpointRead =
  | { kind: "ok"; file: EndpointFile }
  | { kind: "absent" }
  | { kind: "invalid"; code: "schema" | "mode" | "ancestor" | "failure"; detail: string };

/** Writes the resolved endpoints atomically: one unique temp with `wx`, `0600`, then a rename; cleanup on failure. */
export async function writeEndpoints(path: string, file: EndpointFile): Promise<EndpointWrite> {
  const parsed = endpointFileSchema.safeParse(file);
  if (!parsed.success) {
    return {
      kind: "invalid",
      errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
    };
  }
  const dir = dirname(path);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = `${path}.${randomUUID()}.tmp`;
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(temp, "wx", 0o600);
    await handle.writeFile(`${JSON.stringify(parsed.data)}\n`, "utf8");
    await handle.close();
    handle = null;
    await rename(temp, path);
    return { kind: "ok" };
  } catch (error) {
    if (handle !== null) await handle.close().catch(() => undefined);
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

type Ancestor = "directory" | "absent" | "failure";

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

/** Reads the endpoint file: ancestors proven, one `O_NOFOLLOW` open, `fstat` and the read on the same descriptor. */
export async function readEndpoints(path: string): Promise<EndpointRead> {
  if (!path.startsWith("/")) return { kind: "invalid", code: "failure", detail: "a relative path" };
  let current = dirname(resolve(path));
  for (;;) {
    const state = await ancestor(current);
    if (state === "directory") break;
    if (state === "failure") return { kind: "invalid", code: "ancestor", detail: current };
    const parent = dirname(current);
    if (parent === current) return { kind: "invalid", code: "failure", detail: "no root" };
    current = parent;
  }
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { kind: "absent" }
      : { kind: "invalid", code: "mode", detail: "not a readable regular file" };
  }
  try {
    const info = await handle.stat();
    if (!info.isFile()) return { kind: "invalid", code: "mode", detail: "not a regular file" };
    if ((info.mode & 0o777) !== 0o600) return { kind: "invalid", code: "mode", detail: "not 0600" };
    const text = await handle.readFile("utf8");
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { kind: "invalid", code: "schema", detail: "not JSON" };
    }
    const parsed = endpointFileSchema.safeParse(data);
    if (!parsed.success)
      return { kind: "invalid", code: "schema", detail: parsed.error.issues[0]?.message ?? "" };
    return { kind: "ok", file: parsed.data };
  } finally {
    await handle.close();
  }
}

/** The containment rule the writer and the reader share for a file under one directory. */
export const inside = (parent: string, path: string): string => {
  const base = resolve(parent);
  const full = resolve(path);
  if (full !== base && !full.startsWith(`${base}${sep}`))
    throw new Error(`the endpoint file is outside ${parent}`);
  return full;
};
