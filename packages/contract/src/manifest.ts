import { z } from "zod";

/** The closed extension kinds; a new kind enters through a reviewed ADR change, never an unknown string. */
export const KINDS = [
  "harness",
  "forge",
  "store",
  "telemetry",
  "memory",
  "context",
  "persona",
] as const;
export type Kind = (typeof KINDS)[number];

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/;
const LOCAL = /^[a-z0-9][a-z0-9._-]*$/;
const ID = /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/;
const VERSION = z.string().regex(SEMVER, "a semantic version such as 1.2.0");
const KIND = z.enum(KINDS);

export const offerSchema = z.strictObject({
  kind: KIND,
  name: z.string().regex(LOCAL, "a local offer name"),
  version: VERSION,
});
export const useSchema = z.strictObject({
  kind: KIND,
  name: z.string().regex(LOCAL, "a local use name, never an extension id"),
  version: VERSION,
  cardinality: z.enum(["one", "many"]),
  optional: z.boolean(),
});
export const manifestSchema = z.strictObject({
  schema: z.literal(1),
  name: z.string().regex(ID, "an extension id such as @scope/name or name"),
  version: VERSION,
  offers: z.array(offerSchema),
  uses: z.array(useSchema),
});

export type Offer = z.infer<typeof offerSchema>;
export type Use = z.infer<typeof useSchema>;
export type Manifest = z.infer<typeof manifestSchema>;

export type ManifestRead =
  | { kind: "ok"; manifest: Manifest }
  | { kind: "invalid"; errors: string[] };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isExtensionId = (value: string): boolean => value.startsWith("@") || value.includes("/");

/**
 * The closed parser: unknown keys, a foreign schema, a bad version, a duplicate offer/use and an extension id in a
 * use's kind or name are all refused. The backend module's service/health/listen fields are not extension fields.
 */
export function parseManifest(text: string): ManifestRead {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { kind: "invalid", errors: ["the manifest is not JSON"] };
  }
  if (!isObject(data)) return { kind: "invalid", errors: ["the manifest is not an object"] };
  const errors: string[] = [];
  // The explicit extension-id refusal gets its own message before the closed enum refuses the kind.
  if (Array.isArray(data.uses)) {
    for (const [index, use] of data.uses.entries()) {
      if (isObject(use) && typeof use.kind === "string" && isExtensionId(use.kind))
        errors.push(`uses[${index}].kind is an extension id, not a kind`);
      if (isObject(use) && typeof use.name === "string" && isExtensionId(use.name))
        errors.push(`uses[${index}].name is an extension id, not a local use name`);
    }
  }
  if (errors.length > 0) return { kind: "invalid", errors };
  const parsed = manifestSchema.safeParse(data);
  if (!parsed.success) {
    return {
      kind: "invalid",
      errors: parsed.error.issues.map((issue) => {
        const path = issue.path.map(String).join(".");
        return path === "" ? issue.message : `${path}: ${issue.message}`;
      }),
    };
  }
  const manifest = parsed.data;
  const seen = new Set<string>();
  for (const offer of manifest.offers) {
    const key = `${offer.kind}/${offer.name}`;
    if (seen.has(`offer:${key}`)) errors.push(`duplicate offer ${key}`);
    seen.add(`offer:${key}`);
  }
  for (const use of manifest.uses) {
    const key = `${use.kind}/${use.name}`;
    if (seen.has(`use:${key}`)) errors.push(`duplicate use ${key}`);
    seen.add(`use:${key}`);
  }
  if (errors.length > 0) return { kind: "invalid", errors };
  return { kind: "ok", manifest };
}

/** The major of a semantic version, as the negotiation compares it. */
export const majorOf = (version: string): number => Number(version.split(".")[0]);
