import { createHash } from "node:crypto";
import type { Dirent } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";

/**
 * Persona bundle digest (ARCHITECTURE, "Personas, plugins and improvement"): computed over normalized content —
 * paths sorted, LF line endings, and the manifest `digest` field excluded. The same function is the F1d run's
 * evidence source and the F2 loader's integrity check, so the normalization lives in exactly one place.
 */

export interface PersonaManifest {
  name: string;
  version: string;
  digest: string;
}

export type BundleRead = { kind: "ok"; files: Map<string, string> } | { kind: "failure" };

export type PersonaManifestRead = { kind: "ok"; manifest: PersonaManifest } | { kind: "invalid" };

export type PersonaVerify =
  | { kind: "ok"; name: string; version: string; digest: string }
  | { kind: "invalid-bundle" }
  | { kind: "digest-mismatch"; declared: string; computed: string }
  | { kind: "failure" };

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const parts = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function normalizedText(path: string, text: string): string {
  const lf = text.replace(/\r\n|\r/g, "\n");
  if (path !== "plugin.json") return lf;
  try {
    const parsed: unknown = JSON.parse(lf);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return lf;
    const record = { ...(parsed as Record<string, unknown>) };
    delete record.digest;
    return stableStringify(record);
  } catch {
    return lf;
  }
}

/**
 * The canonical bundle digest: entries in path order, each framed as path, byte length and normalized content,
 * hashed with SHA-256. Reordering the input, CRLF/CR line endings, and the manifest `digest` value itself can
 * never change the result; any other byte change does.
 */
export function computePersonaDigest(files: ReadonlyMap<string, string>): string {
  const hash = createHash("sha256");
  const paths = [...files.keys()].sort();
  for (const path of paths) {
    const content = normalizedText(path, files.get(path) ?? "");
    hash.update(path);
    hash.update("\n");
    hash.update(String(Buffer.byteLength(content, "utf8")));
    hash.update("\n");
    hash.update(content);
    hash.update("\n");
  }
  return `sha256:${hash.digest("hex")}`;
}

/** Reads every regular file of a bundle directory as UTF-8 text, keyed by POSIX relative path. */
export async function readPersonaBundle(dir: string): Promise<BundleRead> {
  const files = new Map<string, string>();
  const walk = async (current: string): Promise<boolean> => {
    let entries: Dirent[] | null = null;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      entries = null;
    }
    if (entries === null) return false;
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (!(await walk(full))) return false;
      } else if (entry.isFile()) {
        let text: string | null = null;
        try {
          text = await readFile(full, "utf8");
        } catch {
          text = null;
        }
        if (text === null) return false;
        files.set(relative(dir, full).split(sep).join("/"), text);
      } else {
        return false;
      }
    }
    return true;
  };
  try {
    const rootInfo = await lstat(dir);
    if (!rootInfo.isDirectory()) return { kind: "failure" };
  } catch {
    return { kind: "failure" };
  }
  return (await walk(dir)) ? { kind: "ok", files } : { kind: "failure" };
}

/** The manifest grammar the F1 content ships: a name, a `major.minor.patch` version, and its own digest. */
export function parsePersonaManifest(text: string): PersonaManifestRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "invalid" };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed))
    return { kind: "invalid" };
  const record = parsed as Record<string, unknown>;
  const { name, version, digest } = record;
  if (typeof name !== "string" || !/^[a-z][a-z0-9-]*$/.test(name)) return { kind: "invalid" };
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) return { kind: "invalid" };
  if (typeof digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(digest))
    return { kind: "invalid" };
  return { kind: "ok", manifest: { name, version, digest } };
}

/** Reads a bundle and proves its declared digest is the canonical digest of its normalized content. */
export async function verifyPersonaBundle(dir: string): Promise<PersonaVerify> {
  const read = await readPersonaBundle(dir);
  if (read.kind !== "ok") return { kind: "failure" };
  const manifestText = read.files.get("plugin.json");
  if (manifestText === undefined) return { kind: "invalid-bundle" };
  const manifest = parsePersonaManifest(manifestText);
  if (manifest.kind !== "ok") return { kind: "invalid-bundle" };
  const computed = computePersonaDigest(read.files);
  if (computed !== manifest.manifest.digest) {
    return { kind: "digest-mismatch", declared: manifest.manifest.digest, computed };
  }
  return {
    kind: "ok",
    name: manifest.manifest.name,
    version: manifest.manifest.version,
    digest: computed,
  };
}
