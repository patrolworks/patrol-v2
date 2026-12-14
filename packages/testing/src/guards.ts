import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

/** Every product source of a repository: a package or app source directory, or a scan failure. */
export type Scan = {
  files: { path: string; text: string }[];
  errors: string[];
};

const missing = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === "ENOENT";

const isDirectory = (entry: Dirent): boolean => entry.isDirectory();

const KNOWN_PACKAGES = new Set(["kernel", "orchestrator", "platform", "testing", "contract"]);
const KNOWN_APPS = new Set(["patrol", "shell"]);

/**
 * Reads the product tree and fails closed: a missing package.json means "not a package", every other error is a
 * guard failure (A6, the PR #1 Lesson). A package without `src`, an unreadable directory and an unreadable file are
 * errors, never silently skipped.
 */
export function scan(root: string): Scan {
  const files: { path: string; text: string }[] = [];
  const errors: string[] = [];
  for (const group of ["packages", "apps"]) {
    let packages: Dirent[];
    try {
      packages = readdirSync(join(root, group), { withFileTypes: true });
    } catch (error) {
      if (!missing(error))
        errors.push(`${group}: ${(error as NodeJS.ErrnoException).code ?? "unreadable"}`);
      continue;
    }
    for (const entry of packages) {
      if (!isDirectory(entry)) continue;
      const known = group === "packages" ? KNOWN_PACKAGES : KNOWN_APPS;
      if (!known.has(entry.name)) {
        errors.push(`${group}/${entry.name}: unknown ${group === "packages" ? "package" : "app"}`);
        continue;
      }
      const dir = join(root, group, entry.name);
      try {
        readFileSync(join(dir, "package.json"));
      } catch (error) {
        if (missing(error)) continue;
        errors.push(`${group}/${entry.name}/package.json: unreadable`);
        continue;
      }
      const src = join(dir, "src");
      const walk = (current: string): void => {
        let entries: Dirent[];
        try {
          entries = readdirSync(current, { withFileTypes: true });
        } catch (error) {
          errors.push(
            `${relative(root, current)}: ${(error as NodeJS.ErrnoException).code ?? "unreadable"}`,
          );
          return;
        }
        for (const child of entries) {
          const path = join(current, child.name);
          if (child.isDirectory()) walk(path);
          else if (child.name.endsWith(".ts") && !child.name.endsWith(".test.ts")) {
            try {
              files.push({ path: relative(root, path), text: readFileSync(path, "utf8") });
            } catch {
              errors.push(`${relative(root, path)}: unreadable`);
            }
          }
        }
      };
      try {
        readdirSync(src);
      } catch (error) {
        errors.push(
          `${group}/${entry.name}/src: ${(error as NodeJS.ErrnoException).code ?? "unreadable"}`,
        );
        continue;
      }
      walk(src);
    }
  }
  return { files, errors };
}

export function sourceFiles(root: string): { path: string; text: string }[] {
  return scan(root).files;
}

/** The guard module holds the patterns; the code guards read the product code only. */
export function productFiles(root: string): Scan {
  const result = scan(root);
  return {
    files: result.files.filter(({ path }) => !path.startsWith("packages/testing/")),
    errors: result.errors,
  };
}

const PROCESS_READERS = new Set(["apps/patrol/src/main.ts", "packages/platform/src/clock.ts"]);
const reads =
  /process\.env|Bun\.env|process\.argv|import\.meta\.env|os\.homedir|Date\.now|performance\.now|process\.cwd/;

function codeErrors(root: string): string[] {
  const { files, errors } = productFiles(root);
  const out = [...errors];
  for (const { path, text } of files) {
    if (!PROCESS_READERS.has(path) && reads.test(text)) out.push(`${path}: process read`);
    if (/\/Users\/|\/home\//.test(text)) out.push(`${path}: machine path`);
  }
  return out;
}

/** A3: process reads stay at the composition root; no machine path is in product code. */
export function assertProcessReads(root: string): string[] {
  return codeErrors(root);
}

/**
 * A4: no product code inherits the operator environment into a child (audit #49). Three shapes fail:
 * spreading `process.env` (any spacing), assigning it whole (`env: process.env`, `Object.assign(…,
 * process.env)`), and — the omission the literal check missed — a spawn call whose options carry no
 * explicit `env:` at all, which inherits by default. A spawn whose options are a bare variable passes:
 * its construction site is held to the same literal rules (and to the process-read guard) in that file.
 */
const ENV_SOURCE =
  "(?:process\\s*\\.\\s*env|Bun\\s*\\.\\s*env|import\\s*\\.\\s*meta\\s*\\.\\s*env)(?![\\w.])";
const INHERITED_ENV = new RegExp(
  `\\.\\.\\.\\s*${ENV_SOURCE}|[:=]\\s*${ENV_SOURCE}|Object\\.assign\\s*\\([^)]*${ENV_SOURCE}`,
);
const SPAWN_CALL =
  /(?<![\w.])(?:execFile|execFileSync|exec|execSync|spawn|spawnSync|fork)\s*\(|Bun\.(?:spawn|spawnSync)\s*\(|Bun\.\$\s*`/g;

/** The text of one call, from its opening paren to the matching close, strings and comments skipped. */
function callRegion(text: string, openAt: number): string {
  let depth = 0;
  let quote: string | null = null;
  let templateExpr = 0;
  for (let i = openAt; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    const next = text[i + 1] ?? "";
    if (quote === "`" && templateExpr === 0) {
      if (ch === "\\") i += 1;
      else if (ch === "`") quote = null;
      else if (ch === "$" && next === "{") {
        templateExpr = 1;
        i += 1;
      }
      continue;
    }
    if (quote !== null) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      else if (quote === "`" && ch === "}" && templateExpr > 0) templateExpr = 0;
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "{" || ch === "[") depth += 1;
    else if (ch === ")" || ch === "}" || ch === "]") {
      depth -= 1;
      if (depth === 0) return text.slice(openAt, i + 1);
    }
  }
  return text.slice(openAt);
}

function spawnWithoutEnv(text: string): boolean {
  for (const match of text.matchAll(SPAWN_CALL)) {
    // `Bun.$` inherits by construction and has no options slot to declare an env in: always a violation.
    if (match[0].includes("Bun.$")) return true;
    const openAt = (match.index ?? 0) + match[0].length - 1;
    const region = callRegion(text, openAt);
    if (/[{,]\s*env\s*[:,}]/.test(region)) continue;
    const inner = region.endsWith(")") ? region.slice(0, -1).trimEnd() : region;
    if (/,\s*[A-Za-z_$][\w$]*$/.test(inner)) continue;
    if (/,\s*[A-Za-z_$][\w$.]*\([^)]*\)$/.test(inner)) continue;
    return true;
  }
  return false;
}

const NAMESPACE_CHILD =
  /import\s+\*\s+as\s+[A-Za-z_$][\w$]*\s+from\s+["'](?:node:)?child_process["']/;

/**
 * A4 (#60): `import * as cp from "node:child_process"` puts every spawn behind an alias (`cp.execFileSync(…)`), which
 * the env check cannot see. Product code imports the entry point it uses, by name.
 */
export function assertNoChildProcessNamespace(root: string): string[] {
  const { files, errors } = productFiles(root);
  return [
    ...errors,
    ...files
      .filter(({ text }) => NAMESPACE_CHILD.test(text))
      .map(({ path }) => `${path}: node:child_process namespace import`),
  ];
}

/** The file without its comments: a name mentioned in prose is neither a use nor a definition (#79). */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

const GIT_ARGS = /\[\s*["']git["']/;
const SPAWN_ANY =
  /(?<![\w.])(?:execFile|execFileSync|exec|execSync|spawn|spawnSync|fork)\s*\(|Bun\.(?:spawn|spawnSync)\s*\(/g;
/** The env a git call may carry: the shared helper, an identifier, or a spread of one. A literal is the failure. */
const ENV_VALUE = /env\s*:\s*(?<value>\{[^}]*\}|[A-Za-z_$][\w$.]*(?:\([^)]*\))?)/;
const ENV_SHORTHAND = /[{,]\s*env\s*[,}]/;
const ENV_OK =
  /^(?:checkoutGitEnv\s*\(|[A-Za-z_$][\w$.]*\s*\([^)]*\)\s*$|[A-Za-z_$][\w$.]*\s*$|\{\s*\.\.\.\s*[A-Za-z_$][\w$.]*\s*\})/;
/** The hermetic env is defined once (trust.ts) and copied with additions (the harness's git flags are the exception). */
const ENV_DEFINERS = new Set([
  "packages/platform/src/trust.ts",
  "packages/orchestrator/src/harness/claude.ts",
]);
const ENV_FLAG = /GIT_CONFIG_(?:GLOBAL|NOSYSTEM)\s*:/;

/**
 * The value an identifier is bound to in this file (`const env = …` or `const env = (…) => …`), or null. Used to
 * resolve an `env: env` that is really a literal the file assembles (#79's residue).
 */
function bindingOf(text: string, name: string, before: number): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`(?:const|let|var)\\s+${escaped}\\s*(?::[^=]+)?=\\s*`, "g");
  // The LAST binding before the call: a file with two `env`s is decided on the one this call can see (#80 R2).
  let found: RegExpExecArray | null = null;
  for (const match of text.matchAll(pattern)) {
    if ((match.index ?? 0) >= before) break;
    found = match as RegExpExecArray;
  }
  if (found === null) return null;
  const at = (found.index ?? 0) + found[0].length;
  return text.slice(at, at + 400);
}

/**
 * True when a call to `name` may stand as an env: `checkoutGitEnv` itself, an imported helper (the doc names that
 * limit), or a helper this file defines whose body carries the shared env or a spread of it (#80 R1, #81).
 */
function callIsHeld(text: string, name: string): boolean {
  if (name === "checkoutGitEnv") return true;
  const body = helperBodyOf(text, name);
  if (body === null) return true;
  return /checkoutGitEnv\s*\(|\{\s*\.\.\.\s*[A-Za-z_$]/.test(body);
}

/** A helper defined in this file, by name: its body, or null when the name is imported (the doc names that limit). */
function helperBodyOf(text: string, name: string): string | null {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fn = new RegExp(`function\\s+${escaped}\\s*\\(`).exec(text);
  if (fn !== null)
    return text.slice((fn.index ?? 0) + fn[0].length, (fn.index ?? 0) + fn[0].length + 600);
  const bound = bindingOf(text, name, text.length);
  if (bound === null || !/^\s*\(|^\s*[A-Za-z_$][\w$]*\s*=>/.test(bound)) return null;
  return bound;
}

/**
 * A7: every git spawn in the product runs under `checkoutGitEnv`, decided **per call**: its `env:` is the helper, an
 * identifier, or a spread of one — never a literal the file assembles (the review's R1 on #78: a file-level rule
 * excused `reconcile/git.ts`, which had a second definition of the env and lost `GIT_TERMINAL_PROMPT`). A second
 * definition of the hermetic env anywhere but `trust.ts` (and the harness's documented git flags) is a violation too.
 * A call to a helper the file defines is held to the shared env; a helper that comes from an import is accepted — the
 * limit of a text guard, named rather than hidden.
 */
export function assertGitEnv(root: string): string[] {
  const { files, errors } = productFiles(root);
  const out = [...errors];
  for (const { path, text } of files) {
    if (ENV_FLAG.test(text) && !ENV_DEFINERS.has(path))
      out.push(`${path}: a second definition of the git environment`);
    for (const match of text.matchAll(SPAWN_ANY)) {
      const openAt = (match.index ?? 0) + match[0].length - 1;
      const region = callRegion(text, openAt);
      if (!GIT_ARGS.test(region)) continue;
      const value = ENV_VALUE.exec(region)?.groups?.value?.trim() ?? "";
      // A shorthand `env,` in the options object is the caller's own identifier: accepted, as is a spread of one —
      // unless the identifier is bound to a literal this file assembles, which is the residue #79 names.
      const name = /^[A-Za-z_$][\w$.]*$/.test(value)
        ? value
        : ENV_SHORTHAND.test(region)
          ? "env"
          : "";
      // A call to a helper this file defines is held to the shared env; an imported helper is accepted, and the doc
      // says so — that is the limit of what a text guard can see (#80 R1).
      const called = /^(?<fn>[A-Za-z_$][\w$.]*)\s*\(/.exec(value)?.groups?.fn ?? "";
      if (called !== "") {
        if (!callIsHeld(text, called)) out.push(`${path}: git spawn without checkoutGitEnv`);
        continue;
      }
      if (name !== "") {
        const bound = bindingOf(text, name, match.index ?? 0);
        if (bound === null) continue;
        // The binding is the shared helper, a call to one, a spread of either, or another identifier it names — and a
        // call is held to the same rule as a call at the spawn, which is the form #81 named.
        const boundCall = /^\s*(?<fn>[A-Za-z_$][\w$.]*)\s*\(/.exec(bound)?.groups?.fn ?? "";
        if (boundCall !== "") {
          if (!callIsHeld(text, boundCall)) out.push(`${path}: git spawn without checkoutGitEnv`);
          continue;
        }
        if (/^\s*\{?\s*\.\.\.\s*(?:checkoutGitEnv\s*\(|[A-Za-z_$][\w$.]*)/.test(bound)) continue;
        if (/^\s*[A-Za-z_$][\w$.]*\s*(?:;|\n|$)/.test(bound)) continue;
        out.push(`${path}: git spawn without checkoutGitEnv`);
        continue;
      }
      if (value === "" || !ENV_OK.test(value))
        out.push(`${path}: git spawn without checkoutGitEnv`);
    }
  }
  return out;
}

const READ_ANY = /(?<![\w.])(?:readFileSync|readFile|open|openSync)\s*\(|Bun\.file\s*\(/g;
const SECRET_LITERAL = /["'][^"']*(?:secret|token|credential)[^"']*["']/i;
/** The cross-line shape: a name bound to a secret-looking literal above the read. */
const SECRET_ASSIGN =
  /(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*(?::[^=]+)?=\s*[^\n]*["'`][^"'`]*(?:secret|token|credential)[^"'`]*["'`]/i;
const PRIVATE_READERS = new Set([
  "packages/platform/src/private.ts",
  "packages/platform/src/secrets.ts",
]);

/**
 * A7: a product file that reads a **secret-looking path literal** goes through `readPrivateFile` (one `O_NOFOLLOW` open,
 * `fstat` on the descriptor). Decided per call: the read API and the literal in the same call, or in the two lines above
 * it — the documented limit of the cross-line shape — so a path built further up, or a `tokenizerPath` field, does not
 * trip it, and `Bun.file`/`openSync` do not slip past it (#78 R2, #79).
 */
export function assertPrivateRead(root: string): string[] {
  const { files, errors } = productFiles(root);
  const out = [...errors];
  for (const { path, text } of files) {
    if (PRIVATE_READERS.has(path)) continue;
    // An import or a call, never a mention in a comment (#79).
    if (/readPrivateFile/.test(withoutComments(text))) continue;
    const lines = text.split("\n");
    for (const match of text.matchAll(READ_ANY)) {
      const openAt = (match.index ?? 0) + match[0].length - 1;
      const region = callRegion(text, openAt);
      // The literal may sit on the line that builds the path, up to two lines above the read (#79's cross-line shape).
      const lineAt = text.slice(0, match.index ?? 0).split("\n").length - 1;
      const near = lines.slice(Math.max(0, lineAt - 2), lineAt + 1).join("\n");
      if (SECRET_LITERAL.test(region) || SECRET_ASSIGN.test(near)) {
        out.push(`${path}: private file read without readPrivateFile`);
        break;
      }
    }
  }
  return out;
}

/** A4: no product code spreads the operator environment into a child, and no spawn omits its env. */
export function assertNoSpread(root: string): string[] {
  const { files, errors } = productFiles(root);
  const out = [...errors];
  for (const { path, text } of files) {
    if (INHERITED_ENV.test(text)) out.push(`${path}: inherited environment`);
    else if (spawnWithoutEnv(text)) out.push(`${path}: spawn without env`);
  }
  return out;
}

const DIRECT_OUTPUT =
  /process\.(stdout|stderr)\.write|Bun\.(stdout|stderr)\.write|Bun\.(stdout|stderr)\.writer\s*\(|Bun\.write\s*\(\s*Bun\.(stdout|stderr)|console\.(log|error|warn|info)\s*\(/;

/** A9/T5: only the output boundary writes to stdout or stderr. */
/**
 * The acceptance instrument (scripts/) writes human-facing output too, so the boundary covers it statedly
 * (audit #53): the harness and its entrypoint must go through a sink/logger, never a direct write.
 */
const ACCEPTANCE_SCRIPTS = ["scripts/acceptance/harness.ts", "scripts/acceptance-f1d.ts"];

export function assertOutputBoundary(root: string): string[] {
  const { files, errors } = productFiles(root);
  const scanned = [...files];
  for (const rel of ACCEPTANCE_SCRIPTS) {
    try {
      scanned.push({ path: rel, text: readFileSync(join(root, rel), "utf8") });
    } catch (error) {
      if (!missing(error))
        errors.push(`${rel}: ${(error as NodeJS.ErrnoException).code ?? "unreadable"}`);
    }
  }
  return [
    ...errors,
    ...scanned.flatMap(({ path, text }) =>
      path === "packages/platform/src/stdio.ts" || !DIRECT_OUTPUT.test(text)
        ? []
        : [`${path}: direct output`],
    ),
  ];
}

/** A14: no locale-dependent comparison or formatting. */
export function assertNoLocale(root: string): string[] {
  const { files, errors } = productFiles(root);
  return [
    ...errors,
    ...files
      .filter(({ text }) => /localeCompare|toLocale/.test(text))
      .map(({ path }) => `${path}: locale`),
  ];
}

/** A16: no compatibility narration in product code. */
export function assertNoHistoryWords(root: string): string[] {
  const old = /\b(legacy|archived|backward compat|older (?:bridge|format|record)s?)\b/i;
  const { files, errors } = productFiles(root);
  return [
    ...errors,
    ...files.filter(({ text }) => old.test(text)).map(({ path }) => `${path}: history word`),
  ];
}

/** B5/A6: secret files are read only through the platform secret module; the config path is not a secret. */
export function assertSecretBoundary(root: string): string[] {
  const directRead = /\b(?:readFileSync|readFile|lstat|stat|existsSync)\s*\([^)]*secret/i;
  const { files, errors } = productFiles(root);
  return [
    ...errors,
    ...files.flatMap(({ path, text }) => {
      if (path === "packages/platform/src/secrets.ts") return [];
      const out: string[] = [];
      if (directRead.test(text)) out.push(`${path}: direct secret read`);
      if (text.includes(".config/patrol") && path !== "apps/patrol/src/cli.ts")
        out.push(`${path}: secret path`);
      return out;
    }),
  ];
}

const SPECIFIER = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g;

type Layer =
  | { kind: "package"; name: "kernel" | "orchestrator" | "platform" | "testing" | "contract" }
  | { kind: "app"; name: string };

const layerOf = (path: string): Layer | null => {
  const parts = path.split("/");
  if (parts[0] === "packages" && parts[2] === "src") {
    const name = parts[1] as string;
    if (
      name === "kernel" ||
      name === "orchestrator" ||
      name === "platform" ||
      name === "testing" ||
      name === "contract"
    )
      return { kind: "package", name };
    return null;
  }
  if (parts[0] === "apps" && parts[2] === "src") return { kind: "app", name: parts[1] as string };
  return null;
};

const targetOf = (specifier: string): Layer | null => {
  const match = /^@patrolworks\/([a-z-]+)(?:\/|$)/.exec(specifier);
  if (match === null) return null;
  const name = match[1] as string;
  if (
    name === "kernel" ||
    name === "orchestrator" ||
    name === "platform" ||
    name === "testing" ||
    name === "contract"
  )
    return { kind: "package", name };
  if (name === "patrol" || name === "shell") return { kind: "app", name };
  return { kind: "app", name: `unknown:${name}` };
};

const forbiddenModule =
  /^(?:docker|dockerode|openshell|postgres|pg|pg-[a-z0-9-]+|apple-container|containerization)(?:\/|$)|^@apple\/|^@patrolworks\/(?:omni|tracepatrol|contextpatrol)(?:\/|$)/i;

/** A1: the kernel may use `node:crypto` for deterministic hashing and nothing else from node:/bun:. */
const KERNEL_CRYPTO = "node:crypto";
const isForbiddenKernelModule = (specifier: string): boolean =>
  (specifier.startsWith("node:") || specifier.startsWith("bun:")) && specifier !== KERNEL_CRYPTO;

const CRYPTO_IMPORT =
  /import\s+(?<clause>[^;]*?)\s+from\s+["']node:crypto["']|import\s*\(\s*["']node:crypto["']\s*\)|import\s+["']node:crypto["']/g;

/** The kernel's only crypto form is `import { createHash } from "node:crypto"`; any other clause is refused. */
function cryptoImportErrors(path: string, text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(CRYPTO_IMPORT)) {
    const clause = match.groups?.clause?.trim();
    if (clause === undefined || !/^\{\s*createHash\s*\}$/.test(clause))
      out.push(`${path}: node:crypto is limited to '{ createHash }'`);
  }
  return out;
}

/**
 * O5/O5b/C1/C1b: the ADR 0002 directions, kernel purity, the contract boundary, relative cross-package imports,
 * unknown packages and the forbidden engine/extension modules.
 */
export function assertImportDirection(root: string): string[] {
  const { files, errors } = scan(root);
  const out = [...errors];
  for (const { path, text } of files) {
    const owner = layerOf(path);
    if (owner === null) continue;
    if (owner.kind === "package" && owner.name === "kernel")
      out.push(...cryptoImportErrors(path, text));
    for (const match of text.matchAll(SPECIFIER)) {
      const specifier = match[1] as string;
      if (forbiddenModule.test(specifier)) {
        out.push(`${path}: ${specifier} is not on a product import path`);
        continue;
      }
      if (specifier.startsWith(".")) {
        const resolved = resolve(root, dirname(path), specifier);
        const ownerDir =
          owner.kind === "package"
            ? resolve(root, "packages", owner.name, "src")
            : resolve(root, "apps", owner.name, "src");
        if (!resolved.startsWith(`${ownerDir}/`))
          out.push(`${path}: relative import crosses a package (${specifier})`);
        continue;
      }
      if (owner.kind === "package" && owner.name === "kernel" && isForbiddenKernelModule(specifier))
        out.push(`${path}: kernel imports I/O (${specifier})`);
      const target = targetOf(specifier);
      if (target === null) continue;
      if (target.name.startsWith("unknown:")) {
        out.push(`${path}: unknown package ${specifier}`);
        continue;
      }
      if (owner.kind === "package" && target.kind === "app")
        out.push(`${path}: package imports an app`);
      if (
        owner.kind === "package" &&
        owner.name === "kernel" &&
        target.kind === "package" &&
        target.name !== "kernel"
      )
        out.push(`${path}: kernel imports ${target.name}`);
      if (
        owner.kind === "package" &&
        owner.name === "platform" &&
        target.kind === "package" &&
        (target.name === "orchestrator" || target.name === "kernel")
      )
        out.push(`${path}: platform imports ${target.name}`);
      if (owner.name !== "testing" && target.kind === "package" && target.name === "testing")
        out.push(`${path}: product code imports the testing package`);
      // The contract is standalone: it imports no Patrol package, and the platform never imports it (ADR 0002).
      if (
        owner.kind === "package" &&
        owner.name === "contract" &&
        target.kind === "package" &&
        target.name !== "contract"
      )
        out.push(`${path}: contract imports ${target.name}`);
      if (
        owner.kind === "package" &&
        owner.name === "platform" &&
        target.kind === "package" &&
        target.name === "contract"
      )
        out.push(`${path}: platform imports contract`);
    }
  }
  return out;
}

const ENTROPY =
  /\b(?:randomBytes|randomUUID|randomInt|randomFillSync|randomFill|getRandomValues|generateKey(?:Pair)?(?:Sync)?|createHmac|createSign|createVerify|Math\.random|crypto\.)\b/;

/** A1: the kernel hashes deterministically; entropy APIs are refused (a non-reproducible run is not a flow). */
export function assertKernelEntropy(root: string): string[] {
  const { files, errors } = productFiles(root);
  return [
    ...errors,
    ...files.flatMap(({ path, text }) =>
      path.startsWith("packages/kernel/") && ENTROPY.test(text)
        ? [`${path}: entropy in the kernel`]
        : [],
    ),
  ];
}

/** The omni host fitness, over the product roots: a file past the limit is split, and scan errors fail. */
export function assertLineLimit(root: string, max = 600): string[] {
  const { files, errors } = productFiles(root);
  return [
    ...errors,
    ...files.flatMap(({ path, text }) => {
      const lines = text.split("\n");
      const count = lines.at(-1) === "" ? lines.length - 1 : lines.length;
      return count > max ? [`${path}: ${count} lines`] : [];
    }),
  ];
}

const SWALLOWED = [
  /\.catch\(\s*\(\s*\)\s*=>\s*(?:\{\s*\}|true|false)\s*\)/,
  /catch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)?\s*\}/,
  /catch\s*(?:\([^)]*\))?\s*\{\s*continue\s*;\s*\}/,
  /catch\s*(?:\([^)]*\))?\s*\{\s*return\s*;\s*\}/,
  /catch\s*(?:\([^)]*\))?\s*\{\s*return\s+(?:true|false)\s*;?\s*\}/,
];

/** The issue #6 guard: a swallowed failure is never a result. */
export function assertNoSwallowedCatch(root: string): string[] {
  const { files, errors } = productFiles(root);
  return [
    ...errors,
    ...files.flatMap(({ path, text }) =>
      SWALLOWED.some((pattern) => pattern.test(text)) ? [`${path}: swallowed catch`] : [],
    ),
  ];
}
