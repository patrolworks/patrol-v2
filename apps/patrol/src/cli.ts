import { join, resolve } from "node:path";
import {
  type Check,
  createLogger,
  doctorExit,
  FileSecretSource,
  type LogSink,
  parseConfig,
  readConfig,
  renderDoctor,
  writeInvalidArguments,
  writeUsage,
  writeWithheld,
} from "@patrolworks/platform";

export type CliDeps = {
  home: string;
  cwd: string;
  version: string;
  sink: LogSink;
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

async function configProbe(deps: CliDeps): Promise<Check> {
  const path = join(deps.home, ".config/patrol/patrol.yaml");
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

async function doctor(args: readonly string[], deps: CliDeps): Promise<number> {
  if (args.length > 0) {
    writeInvalidArguments(deps.sink);
    return 2;
  }
  const logger = await output(deps);
  if (logger.state === "closed") return 1;
  const checks: Check[] = [
    await configProbe(deps),
    { name: "version", status: "yes", detail: deps.version },
  ];
  for (const line of renderDoctor(checks)) logger.write("stdout", `${line}\n`);
  return doctorExit(checks);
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
  writeInvalidArguments(deps.sink);
  return 2;
}
