import { createHash } from "node:crypto";
import type { Manifest } from "./manifest.ts";

/** The canonical manifest text: object keys sorted recursively, no whitespace, arrays in their written order. */
export function canonicalManifest(manifest: Manifest): string {
  const sort = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(sort);
    if (typeof value === "object" && value !== null) {
      const record = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(record)
          .sort()
          .map((key) => [key, sort(record[key])]),
      );
    }
    return value;
  };
  return JSON.stringify(sort(manifest));
}

/** The manifest digest: SHA-256 over the canonical UTF-8 text, the same rule at every consumer. */
export function manifestDigest(manifest: Manifest): string {
  return `sha256:${createHash("sha256").update(canonicalManifest(manifest), "utf8").digest("hex")}`;
}
