import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type AgentRuntime,
  type CardSummary,
  type HarnessAdapter,
  runCard,
} from "@patrolworks/orchestrator";
import {
  type Check,
  checkoutOf,
  createLogger,
  doctorExit,
  FileSecretSource,
  type LogSink,
  optInFor,
  parseConfig,
  patrolConfigDir,
  readConfig,
  readTrust,
  recordOptIn,
  renderDoctor,
  resolveCommit,
  revokeOptIn,
  systemClock,
  writeInvalidArguments,
  writeUsage,
  writeWithheld,
} from "@patrolworks/platform";
import { loadApiToken } from "./api-token.ts";

/** What the doctor needs: the operator's home, the checkout the command runs in, and the runtime the root composed. */
export type DoctorDeps = {
  home: string;
  cwd: string;
  version: string;
  mode: AgentRuntime["mode"];
};

export type CliDeps = {
  home: string;
  cwd: string;
  version: string;
  /** The mode of the runtime the composition root would run a card with; the doctor reports it, never a literal. */
  mode: AgentRuntime["mode"];
  /** What `patrol run` needs; the composition root builds it (`buildRunWiring`), and its absence is a refusal. */
  run?: RunDeps | undefined;
  /** The composition root's refusal to select a runtime; `patrol run` reports it instead of "invalid arguments". */
  wiringRefusal?: string | undefined;
  sink: LogSink;
  /** The loopback API port, supplied by the composition root from `PATROL_API_PORT`; board/show require it. */
  apiPort?: string | undefined;
};

const configPath = (args: readonly string[], deps: CliDeps): string | null => {
  const fallback = join(deps.home, ".config/patrol/patrol.yaml");
  if (args.length === 0) return fallback;
  if (args.length === 2 && args[0] === "--file" && args[1] !== undefined && args[1] !== "")
    return resolve(deps.cwd, args[1]);
  return null;
};

async function output(deps: CliDeps) {
  return createLogger({
    home: deps.home,
    source: new FileSecretSource(deps.home),
    sink: deps.sink,
    withheld: () => writeWithheld(deps.sink),
  });
}

async function version(deps: CliDeps): Promise<number> {
  const logger = await output(deps);
  if (logger.state === "closed") return 1;
  logger.write("stdout", `patrol ${deps.version}\n`);
  return 0;
}

async function configCheck(args: readonly string[], deps: CliDeps): Promise<number> {
  const path = configPath(args, deps);
  if (path === null) {
    writeInvalidArguments(deps.sink);
    return 2;
  }
  const logger = await output(deps);
  if (logger.state === "closed") return 1;
  const read = await readConfig(path);
  if (read.kind === "missing") {
    logger.write("stdout", `error: no config at ${path}\n`);
    return 1;
  }
  if (read.kind === "unreadable") {
    logger.write("stdout", `error: cannot read ${path}\n`);
    return 1;
  }
  const parsed = parseConfig(read.text);
  if (!parsed.ok) {
    for (const error of parsed.errors) logger.write("stdout", `${error.path}: ${error.message}\n`);
    return 1;
  }
  logger.write("stdout", "ok\n");
  return 0;
}

async function configProbe(home: string): Promise<Check> {
  const path = join(home, ".config/patrol/patrol.yaml");
  const read = await readConfig(path);
  if (read.kind === "missing")
    return { name: "config", status: "no", detail: `no config at ${path}` };
  if (read.kind === "unreadable")
    return { name: "config", status: "unknown", detail: `cannot read ${path}` };
  const parsed = parseConfig(read.text);
  if (!parsed.ok)
    return {
      name: "config",
      status: "no",
      detail: parsed.errors.map((error) => `${error.path}: ${error.message}`).join("; "),
    };
  return { name: "config", status: "yes" };
}

/** The typed doctor checks, shared by the local `doctor` command and the API doctor route. */
export async function doctorChecks(deps: DoctorDeps): Promise<Check[]> {
  return [
    await configProbe(deps.home),
    modeProbe(deps.mode),
    await trustProbe(deps.home, deps.cwd),
    { name: "version", status: "yes", detail: deps.version },
  ];
}

/**
 * The runtime mode, taken from the composition root's runtime rather than written here: a mode this function chose
 * itself could never fail. The only mode that can run a card in F1 is `local-trusted`; the off switch reports `no`
 * and says which switch it is (issue #38, R1).
 */
function modeProbe(mode: AgentRuntime["mode"]): Check {
  return mode === "local-trusted"
    ? { name: "runtime", status: "yes", detail: mode }
    : { name: "runtime", status: "no", detail: `${mode}: no runtime is wired` };
}

/**
 * The operator's opt-in for the checkout the command runs in, matched by canonical path *and* the root commit the
 * record names: a record for another repository, or for this path at another root, is `no`, never `yes`. Tri-state:
 * an unreadable or malformed trust file is `unknown`, never an empty list, and a directory that is not a git
 * repository is `unknown` too. The diagnostic never prints a path (T14).
 */
async function trustProbe(home: string, cwd: string): Promise<Check> {
  const trust = await readTrust(home);
  if (trust.kind === "invalid") return { name: "trust", status: "unknown", detail: trust.reason };
  if (trust.kind === "absent")
    return { name: "trust", status: "no", detail: "no repository opted in" };
  const checkout = checkoutOf(cwd, home);
  if (checkout === null)
    return {
      name: "trust",
      status: "unknown",
      detail: "the working directory is not a git repository",
    };
  return optInFor(trust.records, checkout.topLevel, checkout.root) === null
    ? { name: "trust", status: "no", detail: "this checkout is not opted in" }
    : { name: "trust", status: "yes", detail: "this checkout is opted in" };
}

async function doctor(args: readonly string[], deps: CliDeps): Promise<number> {
  if (args.length > 0) {
    writeInvalidArguments(deps.sink);
    return 2;
  }
  const logger = await output(deps);
  if (logger.state === "closed") return 1;
  const checks = await doctorChecks({
    home: deps.home,
    cwd: deps.cwd,
    version: deps.version,
    mode: deps.mode,
  });
  for (const line of renderDoctor(checks)) logger.write("stdout", `${line}\n`);
  return doctorExit(checks);
}

/**
 * `patrol trust <repo>` and `patrol trust --revoke <repo>` (F1d-real, #59 point 9): the only writer of the opt-in.
 *
 * Grant resolves the checkout's top level and its root commit under the fixed git environment (`checkoutOf`), shows
 * both, and writes the record atomically at `0600`; it is idempotent. A path that is not a git checkout is a typed
 * refusal with zero effect. Revoke takes the record back: an absent file or no record for this path is a refusal, and
 * an invalid trust file is refused and left untouched (`revokeOptIn`); the last removal leaves `records: []`.
 */
async function trust(args: readonly string[], deps: CliDeps): Promise<number> {
  const revoke = args[0] === "--revoke";
  const rest = revoke ? args.slice(1) : args;
  if (rest.length !== 1 || (rest[0] as string).trim() === "") {
    writeInvalidArguments(deps.sink);
    return 2;
  }
  const target = resolve(deps.cwd, rest[0] as string);
  const logger = await output(deps);
  if (logger.state === "closed") return 1;
  const checkout = checkoutOf(target, deps.home);
  if (checkout === null) {
    logger.write("stdout", "error: not a git repository (no top level and root commit)\n");
    return 1;
  }
  if (revoke) {
    const result = await revokeOptIn(deps.home, checkout.topLevel);
    if (result.kind === "invalid") {
      logger.write("stdout", `error: trust record invalid: ${result.reason}\n`);
      return 1;
    }
    if (result.kind === "absent" || result.kind === "not-recorded") {
      logger.write("stdout", "error: no opt-in record for this checkout\n");
      return 1;
    }
    logger.write("stdout", `revoked ${checkout.topLevel}\n`);
    logger.write("stdout", `remaining ${result.remaining}\n`);
    return 0;
  }
  // Grant reads the trust file first: `recordOptIn` throws on a file it cannot parse or that is not `0600`, and the
  // command must refuse with the same typed line as `--revoke` instead of a raw exception.
  const current = await readTrust(deps.home);
  if (current.kind === "invalid") {
    logger.write("stdout", `error: trust record invalid: ${current.reason}\n`);
    return 1;
  }
  recordOptIn(deps.home, checkout.topLevel, checkout.root);
  logger.write("stdout", `trusted ${checkout.topLevel}\n`);
  logger.write("stdout", `root ${checkout.root}\n`);
  return 0;
}

/** What `patrol run` wires: the harness, the runtime, the persona bundle and where the artifact and the store live. */
export type RunDeps = {
  harness: HarnessAdapter;
  runtime: AgentRuntime;
  personaDir: string;
  storePath: string;
  forgeDir: string;
  rubric: { categories: readonly string[]; sha256: string; document?: unknown };
  /** The stage rules the run obeys; the root names the review attempts, the loop owns the rest. */
  rules?: { max_review_attempts: number; maxRepairs?: number } | undefined;
};

/**
 * `patrol run <card> [--brief FILE] [--base SHA] [--title TEXT]`: one card through the F1 loop, published to the
 * local forge, with the run's evidence written where the operator asks (F1d-real, #59). Every refusal comes from
 * `runCard`: the pre-checks (opt-in, no remotes), the persona, the empty brief.
 */
async function runCommand(args: readonly string[], deps: CliDeps): Promise<number> {
  const wiringReason = deps.wiringRefusal;
  if (wiringReason !== undefined) {
    const logger = await output(deps);
    if (logger.state === "closed") return 1;
    logger.write("stdout", `error: ${wiringReason}\n`);
    return 1;
  }
  if (deps.run === undefined) {
    writeInvalidArguments(deps.sink);
    return 2;
  }
  const [id, ...rest] = args;
  if (id === undefined || id.trim() === "" || id.startsWith("--")) {
    writeInvalidArguments(deps.sink);
    return 2;
  }
  const flag = (name: string): string | null => {
    const at = rest.indexOf(name);
    return at >= 0 ? (rest[at + 1] ?? null) : null;
  };
  const briefPath = flag("--brief");
  if (briefPath === null) {
    writeInvalidArguments(deps.sink);
    return 2;
  }
  const logger = await output(deps);
  if (logger.state === "closed") return 1;
  let brief: string;
  try {
    brief = readFileSync(briefPath, "utf8");
  } catch {
    logger.write("stdout", "error: the brief file cannot be read\n");
    return 1;
  }
  if (brief.trim() === "") {
    logger.write("stdout", "error: the brief is empty\n");
    return 1;
  }
  // `--base` (or `HEAD`) is a revision, and the loop and the evidence both demand the 40-hex commit it names.
  const resolvedBase = resolveCommit(deps.cwd, flag("--base") ?? "HEAD", deps.home);
  if (resolvedBase === null) {
    logger.write("stdout", "error: the base is not a commit of this checkout\n");
    return 1;
  }
  const report = await runCard({
    card: {
      id,
      title: flag("--title") ?? id,
      brief,
      baseSha: resolvedBase,
    },
    home: deps.home,
    repo: deps.cwd,
    storePath: deps.run.storePath,
    forgeDir: deps.run.forgeDir,
    evidencePath: join(deps.run.storePath, "..", "evidence.json"),
    personaDir: deps.run.personaDir,
    harness: deps.run.harness,
    runtime: deps.run.runtime,
    clock: systemClock,
    rubric: deps.run.rubric,
    ...(deps.run.rules === undefined
      ? {}
      : {
          rules: {
            handoff: "automatic" as const,
            max_review_attempts: deps.run.rules.max_review_attempts,
            // The repair budget the composition root configured reaches the loop: dropping it read as the default 1
            // (issue #74), so `maxRepairs: 0` still spent a repair turn.
            ...(deps.run.rules.maxRepairs === undefined
              ? {}
              : { maxRepairs: deps.run.rules.maxRepairs }),
          },
        }),
  });
  for (const gate of report.gates) logger.write("stdout", `gate ${gate.name} ${gate.verdict}\n`);
  if (report.refusal !== null) {
    logger.write("stdout", `error: ${report.refusal}\n`);
    return 1;
  }
  logger.write("stdout", `head ${report.headSha ?? "-"}\n`);
  return report.ok ? 0 : 1;
}

/**
 * Renders untrusted text (card titles come from repositories) safe for a terminal: every C0/C1 control and
 * DEL becomes a literal `\xNN`, so a planted escape sequence prints as text and never acts. Readable text
 * survives untouched.
 */
export function neutralizeControlChars(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    out +=
      code < 0x20 || (code >= 0x7f && code <= 0x9f)
        ? `\\x${code.toString(16).padStart(2, "0")}`
        : ch;
  }
  return out;
}

type ApiReply = { kind: "ok"; body: unknown } | { kind: "error"; line: string };

async function apiGet(deps: CliDeps, path: string): Promise<ApiReply> {
  const portText = deps.apiPort;
  if (
    portText === undefined ||
    !/^[0-9]+$/.test(portText) ||
    Number(portText) < 1 ||
    Number(portText) > 65_535
  ) {
    return { kind: "error", line: "error: api port not configured" };
  }
  const loaded = await loadApiToken(join(patrolConfigDir(deps.home), "api-token"));
  if (loaded.kind !== "ok") return { kind: "error", line: `error: api token ${loaded.kind}` };
  const origin = `http://127.0.0.1:${portText}`;
  let response: Response;
  try {
    response = await fetch(`${origin}${path}`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${loaded.token}`,
        origin,
        accept: "application/json",
      },
      redirect: "manual",
    });
  } catch {
    return { kind: "error", line: "error: api unreachable" };
  }
  if (response.status === 200) {
    try {
      return { kind: "ok", body: (await response.json()) as unknown };
    } catch {
      return { kind: "error", line: "error: api request failed" };
    }
  }
  if (response.status === 401) return { kind: "error", line: "error: api unauthorized" };
  if (response.status === 403) return { kind: "error", line: "error: api forbidden" };
  if (response.status === 404) return { kind: "error", line: "error: not found" };
  if (response.status === 503) return { kind: "error", line: "error: board unavailable" };
  return { kind: "error", line: `error: api request failed (${response.status})` };
}

function cardLine(card: CardSummary): string {
  const reason =
    typeof card.blockedReason === "string"
      ? ` (reason: ${neutralizeControlChars(card.blockedReason)})`
      : "";
  return `${card.id} ${card.state} ${card.stage} r${card.round} ${neutralizeControlChars(card.title)}${reason}`;
}

async function boardCommand(deps: CliDeps): Promise<number> {
  const logger = await output(deps);
  if (logger.state === "closed") return 1;
  const reply = await apiGet(deps, "/board");
  if (reply.kind === "error") {
    logger.write("stdout", `${reply.line}\n`);
    return 1;
  }
  const cards = (reply.body as { cards?: unknown })?.cards;
  if (!Array.isArray(cards)) {
    logger.write("stdout", "error: api request failed\n");
    return 1;
  }
  if (cards.length === 0) {
    logger.write("stdout", "ok\n");
    return 0;
  }
  for (const card of cards as CardSummary[]) logger.write("stdout", `${cardLine(card)}\n`);
  return 0;
}

async function showCommand(args: readonly string[], deps: CliDeps): Promise<number> {
  if (args.length !== 1 || args[0] === undefined || args[0] === "") {
    writeInvalidArguments(deps.sink);
    return 2;
  }
  const logger = await output(deps);
  if (logger.state === "closed") return 1;
  const reply = await apiGet(deps, `/cards/${encodeURIComponent(args[0])}`);
  if (reply.kind === "error") {
    const line =
      reply.line === "error: not found"
        ? `error: not found: ${neutralizeControlChars(args[0])}`
        : reply.line;
    logger.write("stdout", `${line}\n`);
    return 1;
  }
  const card = reply.body as CardSummary;
  logger.write("stdout", `${cardLine(card)}\n`);
  logger.write("stdout", `repo ${neutralizeControlChars(card.repo)}\n`);
  logger.write("stdout", `updated ${card.updatedAtMs}\n`);
  return 0;
}

/** The command table; the composition root supplies the process values. */
export async function run(argv: readonly string[], deps: CliDeps): Promise<number> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "--help") {
    if (rest.length > 0) {
      writeInvalidArguments(deps.sink);
      return 2;
    }
    writeUsage(deps.sink);
    return 0;
  }
  if (command === "--version") {
    if (rest.length > 0) {
      writeInvalidArguments(deps.sink);
      return 2;
    }
    return version(deps);
  }
  if (command === "config")
    return configCheck(rest[0] === "check" ? rest.slice(1) : ["invalid"], deps);
  if (command === "doctor") return doctor(rest, deps);
  if (command === "trust") return trust(rest, deps);
  if (command === "run") return runCommand(rest, deps);
  if (command === "board") {
    if (rest.length > 0) {
      writeInvalidArguments(deps.sink);
      return 2;
    }
    return boardCommand(deps);
  }
  if (command === "show") return showCommand(rest, deps);
  writeInvalidArguments(deps.sink);
  return 2;
}
