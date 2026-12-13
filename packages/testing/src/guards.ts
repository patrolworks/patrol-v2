import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/** The product source roots of a repository: the packages and apps, never docs, tests or scripts. */
export function productRoots(root: string): string[] {
  const roots: string[] = [];
  for (const group of ["packages", "apps"]) {
    const dir = join(root, group);
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      try {
        readFileSync(join(dir, name, "package.json"));
        roots.push(join(dir, name, "src"));
      } catch {
        // Not a workspace package.
      }
    }
  }
  return roots;
}

export function sourceFiles(root: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  const walk = (dir: string): void => {
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts"))
        out.push({ path: relative(root, path), text: readFileSync(path, "utf8") });
    }
  };
  for (const dir of productRoots(root)) walk(dir);
  return out;
}

/** The guard module holds the patterns themselves; the code guards read the product code only. */
export function productFiles(root: string): { path: string; text: string }[] {
  return sourceFiles(root).filter(({ path }) => !path.startsWith("packages/testing/"));
}

const PROCESS_READERS = new Set(["apps/patrol/src/main.ts"]);
const reads =
  /process\.env|Bun\.env|process\.argv|import\.meta\.env|os\.homedir|Date\.now|performance\.now|process\.cwd/;

/** A3: process reads stay at the composition root; no machine path is in product code. */
export function assertProcessReads(root: string): string[] {
  return productFiles(root).flatMap(({ path, text }) => {
    const errors: string[] = [];
    if (!PROCESS_READERS.has(path) && reads.test(text)) errors.push(`${path}: process read`);
    if (/\/Users\/|\/home\//.test(text)) errors.push(`${path}: machine path`);
    return errors;
  });
}

/** A4: no product code spreads the operator environment into a child. */
export function assertNoSpread(root: string): string[] {
  return productFiles(root)
    .filter(({ text }) => text.includes("...process.env"))
    .map(({ path }) => `${path}: ...process.env`);
}

const DIRECT_OUTPUT =
  /process\.(stdout|stderr)\.write|Bun\.(stdout|stderr)\.write|Bun\.(stdout|stderr)\.writer\s*\(|Bun\.write\s*\(\s*Bun\.(stdout|stderr)|console\.(log|error|warn|info)\s*\(/;

/** A9/T5: only the output boundary writes to stdout or stderr. */
export function assertOutputBoundary(root: string): string[] {
  return productFiles(root).flatMap(({ path, text }) =>
    path === "packages/platform/src/stdio.ts" || !DIRECT_OUTPUT.test(text)
      ? []
      : [`${path}: direct output`],
  );
}

/** A14: no locale-dependent comparison or formatting. */
export function assertNoLocale(root: string): string[] {
  return productFiles(root)
    .filter(({ text }) => /localeCompare|toLocale/.test(text))
    .map(({ path }) => `${path}: locale`);
}

/** A16: no compatibility narration in product code. */
export function assertNoHistoryWords(root: string): string[] {
  const old = /\b(legacy|archived|backward compat|older (?:bridge|format|record)s?)\b/i;
  return productFiles(root)
    .filter(({ text }) => old.test(text))
    .map(({ path }) => `${path}: history word`);
}

/** B5/A6: secret files are read only through the platform secret module; the config path is not a secret. */
export function assertSecretBoundary(root: string): string[] {
  const directRead = /\b(?:readFileSync|readFile|lstat|stat|existsSync)\s*\([^)]*secret/i;
  return productFiles(root).flatMap(({ path, text }) => {
    if (path === "packages/platform/src/secrets.ts") return [];
    const errors: string[] = [];
    if (directRead.test(text)) errors.push(`${path}: direct secret read`);
    if (text.includes(".config/patrol") && path !== "apps/patrol/src/cli.ts")
      errors.push(`${path}: secret path`);
    return errors;
  });
}

const SPECIFIER = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g;

const packageOf = (
  path: string,
): { layer: "kernel" | "orchestrator" | "platform" | "testing" | "app"; name: string } | null => {
  const parts = path.split("/");
  if (parts[0] === "packages" && parts[2] === "src") {
    const name = parts[1] as string;
    if (name === "kernel" || name === "orchestrator" || name === "platform" || name === "testing")
      return { layer: name, name };
    return { layer: "platform", name };
  }
  if (parts[0] === "apps" && parts[2] === "src") return { layer: "app", name: parts[1] as string };
  return null;
};

/**
 * O5/O5b: kernel imports neither orchestrator nor platform; packages never import apps; product code never imports
 * the testing package; and no Docker, OpenShell, PostgreSQL or extension module is on any product import path.
 */
export function assertImportDirection(root: string): string[] {
  const errors: string[] = [];
  const forbiddenModule =
    /^(?:docker|openshell|postgres|pg)(?:\/|$)|^@patrolworks\/(?:omni|tracepatrol|contextpatrol)(?:\/|$)/i;
  for (const { path, text } of sourceFiles(root)) {
    const owner = packageOf(path);
    if (owner === null) continue;
    for (const match of text.matchAll(SPECIFIER)) {
      const specifier = match[1] as string;
      if (forbiddenModule.test(specifier)) {
        errors.push(`${path}: ${specifier} is not on a product import path`);
        continue;
      }
      const target = /^@patrolworks\/(kernel|orchestrator|platform|testing|patrol)(?:\/|$)/.exec(
        specifier,
      );
      if (target === null) continue;
      const name = target[1] as string;
      if (
        owner.layer === "kernel" &&
        (name === "orchestrator" || name === "platform" || name === "patrol" || name === "testing")
      )
        errors.push(`${path}: kernel imports ${name}`);
      if (owner.layer !== "app" && name === "patrol")
        errors.push(`${path}: package imports an app`);
      if (owner.layer !== "testing" && name === "testing")
        errors.push(`${path}: product code imports the testing package`);
    }
  }
  return errors;
}

const SWALLOWED = [
  /\.catch\(\s*\(\s*\)\s*=>\s*(?:\{\s*\}|true|false)\s*\)/,
  /catch\s*(?:\([^)]*\))?\s*\{\s*\}/,
  /catch\s*\{\s*return\s+(?:true|false)\s*;?\s*\}/,
];

/** The issue #15 guard: a swallowed failure is never a result. */
export function assertNoSwallowedCatch(root: string): string[] {
  return sourceFiles(root).flatMap(({ path, text }) =>
    SWALLOWED.some((pattern) => pattern.test(text)) ? [`${path}: swallowed catch`] : [],
  );
}
