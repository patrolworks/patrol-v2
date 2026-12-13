import { lstat, readFile, stat } from "node:fs/promises";
import { isMap, isSeq, type Node, type Pair, parseAllDocuments } from "yaml";
import { absentAfterAncestors } from "./secrets.ts";

export type Policy = {
  operators: string[];
};

export type Config = {
  version: 1;
  instance: string;
  owner: string;
  repositories: Record<string, Policy>;
};

export type ConfigError = { path: string; message: string };

export type ParseResult = { ok: true; config: Config } | { ok: false; errors: ConfigError[] };

export type ReadResult =
  | { kind: "ok"; text: string }
  | { kind: "missing" }
  | { kind: "unreadable" };

export const RESERVED_INSTANCE = "patrol";
export const INSTANCE_MAX = 19;
const INSTANCE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

/** A typed problem with an instance name, or null. `patrol` is reserved: its derived resources collide. */
export function instanceProblem(value: string): string | null {
  if (!INSTANCE.test(value)) return "must be lowercase letters, digits and dashes";
  if (value.length > INSTANCE_MAX) return `must be at most ${INSTANCE_MAX} characters`;
  if (value === RESERVED_INSTANCE) return "is reserved for the machine's live installation";
  return null;
}

const ROOT_KEYS = ["version", "instance", "owner", "repositories"] as const;
const POLICY_KEYS = ["operators"] as const;
const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const keyOf = (pair: Pair): string => {
  const key = pair.key as Node | null;
  if (key !== null && "value" in key && typeof key.value === "string") return key.value;
  return "<key>";
};

function duplicates(node: Node | null, path: string, errors: ConfigError[]): void {
  if (isMap(node)) {
    const seen = new Set<string>();
    for (const pair of node.items) {
      const key = keyOf(pair);
      const child = path === "" ? key : `${path}.${key}`;
      if (seen.has(key)) errors.push({ path: child, message: "duplicate key" });
      seen.add(key);
      duplicates(pair.value as Node | null, child, errors);
    }
    return;
  }
  if (isSeq(node)) {
    node.items.forEach((item, index) => {
      duplicates(item as Node | null, `${path}[${index}]`, errors);
    });
  }
}

const fail = (errors: ConfigError[], path: string, message: string): void => {
  errors.push({ path, message });
};

const stringArray = (value: unknown, path: string, errors: ConfigError[]): string[] | null => {
  if (!Array.isArray(value)) {
    fail(errors, path, "must be an array of non-empty strings");
    return null;
  }
  const result: string[] = [];
  value.forEach((item, index) => {
    if (typeof item !== "string" || item.trim() === "") {
      fail(errors, `${path}[${index}]`, "must be a non-empty string");
    } else {
      result.push(item);
    }
  });
  return result;
};

function policy(value: unknown, path: string, errors: ConfigError[]): Policy | null {
  if (!isRecord(value)) {
    fail(errors, path, "must be an object");
    return null;
  }
  for (const key of Object.keys(value)) {
    if (!(POLICY_KEYS as readonly string[]).includes(key))
      fail(errors, `${path}.${key}`, "unknown key");
  }
  for (const key of POLICY_KEYS) {
    if (!(key in value)) fail(errors, `${path}.${key}`, "is required");
  }
  const operators =
    "operators" in value ? stringArray(value.operators, `${path}.operators`, errors) : null;
  return operators === null ? null : { operators };
}

/**
 * Validates the parsed YAML value; it collects every error and never includes a value in one. Only the keys of
 * features present are accepted: `engine` joins at F2 and there is no PostgreSQL key (O1).
 */
export function validateConfig(raw: unknown): ConfigError[] {
  const errors: ConfigError[] = [];
  if (!isRecord(raw)) {
    return [{ path: "config", message: "must be an object" }];
  }
  for (const key of Object.keys(raw)) {
    if (!(ROOT_KEYS as readonly string[]).includes(key)) fail(errors, key, "unknown key");
  }
  if (!("version" in raw)) fail(errors, "version", "is required");
  else if (raw.version !== 1) fail(errors, "version", "must be 1");

  if (!("instance" in raw)) fail(errors, "instance", "is required");
  else if (typeof raw.instance !== "string" || raw.instance.trim() === "") {
    fail(errors, "instance", "must be a non-empty string");
  } else {
    const problem = instanceProblem(raw.instance);
    if (problem !== null) fail(errors, "instance", problem);
  }

  if (!("owner" in raw)) fail(errors, "owner", "is required");
  else if (typeof raw.owner !== "string" || !OWNER.test(raw.owner)) {
    fail(errors, "owner", "must be a GitHub owner");
  }

  let repositories: Record<string, Policy> | null = null;
  if (!("repositories" in raw)) fail(errors, "repositories", "is required");
  else if (!isRecord(raw.repositories)) fail(errors, "repositories", "must be an object");
  else {
    repositories = {};
    for (const [name, value] of Object.entries(raw.repositories)) {
      const path = `repositories.${name}`;
      if (!REPOSITORY.test(name)) fail(errors, path, "must be owner/name");
      const parsed = policy(value, path, errors);
      if (parsed !== null) repositories[name] = parsed;
    }
  }

  if (errors.length > 0) return errors;
  return [];
}

/** Parses one YAML mapping, rejects duplicate keys on the AST, and validates the result. */
export function parseConfig(text: string): ParseResult {
  const documents = parseAllDocuments(text, { uniqueKeys: false });
  if (documents.length !== 1) {
    return {
      ok: false,
      errors: [{ path: "config", message: "must contain exactly one YAML document" }],
    };
  }
  const document = documents[0];
  if (document === undefined || document.errors.length > 0) {
    return { ok: false, errors: [{ path: "config", message: "invalid YAML" }] };
  }
  const errors: ConfigError[] = [];
  duplicates(document.contents as Node | null, "", errors);
  let raw: unknown;
  try {
    raw = document.toJS();
  } catch {
    return { ok: false, errors: [{ path: "config", message: "invalid YAML" }] };
  }
  errors.push(...validateConfig(raw));
  if (errors.length > 0) {
    const unique = new Map(errors.map((error) => [`${error.path}\u0000${error.message}`, error]));
    const compare = (a: ConfigError, b: ConfigError): number =>
      a.path < b.path
        ? -1
        : a.path > b.path
          ? 1
          : a.message < b.message
            ? -1
            : a.message > b.message
              ? 1
              : 0;
    return { ok: false, errors: [...unique.values()].sort(compare) };
  }
  return { ok: true, config: raw as Config };
}

/**
 * A missing file is confirmed only through the ancestor proof (A6): a dangling link or a parent that is not a
 * directory is `unreadable`, never `missing`.
 */
export async function readConfig(path: string): Promise<ReadResult> {
  try {
    await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { kind: "unreadable" };
    const state = await absentAfterAncestors(path);
    return state.kind === "absent" ? { kind: "missing" } : { kind: "unreadable" };
  }
  try {
    const info = await stat(path);
    if (!info.isFile()) return { kind: "unreadable" };
    return { kind: "ok", text: await readFile(path, "utf8") };
  } catch {
    return { kind: "unreadable" };
  }
}
