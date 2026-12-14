import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReviewRules } from "@patrolworks/kernel";
import { stableStringify } from "./persona.ts";

/**
 * The one review rubric (brief R): four exact keys — correctness, tests, scope, safety — each with one line per review
 * stage and the 0-4 scale, and the three severities. The digest is the bare hex SHA-256 of the canonical JSON without
 * the `sha256` field, using the same `stableStringify` as the persona digest; a declared digest that does not match is
 * refused at load, before any turn (zero effect).
 */

export const REVIEW_STAGES = ["spec-review", "plan-review", "build-review"] as const;
export const SCALE_POINTS = ["0", "1", "2", "3", "4"] as const;
export const SEVERITIES = ["blocking", "major", "minor"] as const;

export type RubricCategory = {
  stages: Record<(typeof REVIEW_STAGES)[number], string>;
  scale: Record<(typeof SCALE_POINTS)[number], string>;
};

export type RubricSeverity = { means: string; examples: readonly string[] };

export type RubricDocument = {
  name: string;
  version: string;
  categories: Record<string, RubricCategory>;
  severities: Record<(typeof SEVERITIES)[number], RubricSeverity>;
  sha256: string;
};

export type LoadedRubric = { digest: string; document: RubricDocument };

export type RubricRead =
  | { kind: "ok"; rubric: LoadedRubric }
  | { kind: "invalid"; reason: string }
  | { kind: "digest-mismatch"; declared: string; computed: string }
  | { kind: "failure"; reason: string };

const NAME = /^[a-z][a-z0-9-]{1,40}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const CATEGORY = /^[a-z][a-z_]{1,30}$/;
const HEX = /^[0-9a-f]{64}$/;

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

const hasKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const got = Object.keys(value).sort();
  const want = [...keys].sort();
  return got.length === want.length && got.every((key, index) => key === want[index]);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function parseCategory(value: unknown): RubricCategory | null {
  if (!isRecord(value) || !hasKeys(value, ["stages", "scale"])) return null;
  const stages = value.stages;
  const scale = value.scale;
  if (!isRecord(stages) || !hasKeys(stages, REVIEW_STAGES)) return null;
  if (!isRecord(scale) || !hasKeys(scale, SCALE_POINTS)) return null;
  for (const stage of REVIEW_STAGES) if (!isText(stages[stage])) return null;
  for (const point of SCALE_POINTS) if (!isText(scale[point])) return null;
  return { stages: stages as RubricCategory["stages"], scale: scale as RubricCategory["scale"] };
}

function parseSeverity(value: unknown): RubricSeverity | null {
  if (!isRecord(value) || !hasKeys(value, ["means", "examples"])) return null;
  if (!isText(value.means) || !Array.isArray(value.examples) || value.examples.length === 0)
    return null;
  if (!value.examples.every(isText)) return null;
  return { means: value.means, examples: value.examples };
}

/** The strict document shape; anything else is refused, never coerced. */
function parseDocument(value: unknown): RubricDocument | null {
  if (
    !isRecord(value) ||
    !hasKeys(value, ["name", "version", "categories", "severities", "sha256"])
  )
    return null;
  if (!isText(value.name) || !NAME.test(value.name)) return null;
  if (!isText(value.version) || !VERSION.test(value.version)) return null;
  if (!isText(value.sha256) || !HEX.test(value.sha256)) return null;
  if (!isRecord(value.categories) || Object.keys(value.categories).length === 0) return null;
  const categories: Record<string, RubricCategory> = {};
  for (const [key, category] of Object.entries(value.categories)) {
    if (!CATEGORY.test(key)) return null;
    const parsed = parseCategory(category);
    if (parsed === null) return null;
    categories[key] = parsed;
  }
  if (!isRecord(value.severities) || !hasKeys(value.severities, SEVERITIES)) return null;
  const severities: Record<string, RubricSeverity> = {};
  for (const severity of SEVERITIES) {
    const parsed = parseSeverity(value.severities[severity]);
    if (parsed === null) return null;
    severities[severity] = parsed;
  }
  return {
    name: value.name,
    version: value.version,
    categories,
    severities: severities as RubricDocument["severities"],
    sha256: value.sha256,
  };
}

/** The canonical digest: bare hex SHA-256 of the document without its `sha256` field. */
export function rubricDigest(document: RubricDocument): string {
  const { sha256: _declared, ...rest } = document;
  return createHash("sha256").update(stableStringify(rest)).digest("hex");
}

export function parseRubric(text: string): RubricRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: "invalid", reason: "the rubric is not JSON" };
  }
  const document = parseDocument(parsed);
  if (document === null)
    return { kind: "invalid", reason: "the document does not match the rubric shape" };
  const computed = rubricDigest(document);
  if (computed !== document.sha256)
    return { kind: "digest-mismatch", declared: document.sha256, computed };
  return { kind: "ok", rubric: { digest: computed, document } };
}

export async function loadRubric(dir: string): Promise<RubricRead> {
  let text: string;
  try {
    text = await readFile(join(dir, "rubric.json"), "utf8");
  } catch (error) {
    return { kind: "failure", reason: String(error) };
  }
  return parseRubric(text);
}

/** The kernel's review rules from the verified rubric: the keys and the bare digest. */
export function rubricRules(rubric: LoadedRubric): ReviewRules {
  return {
    categories: new Set(Object.keys(rubric.document.categories)),
    rubric_sha256: rubric.digest,
  };
}
