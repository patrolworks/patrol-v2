import { expect, test } from "bun:test";
import {
  appendFileSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createLogger,
  FileSecretSource,
  type LogSink,
  type SecretRead,
  type SecretSource,
  type Stream,
} from "@patrolworks/platform";
import {
  assertLogContract,
  assertPatternsAndForms,
  SECRET,
  type SourceFactory,
} from "@patrolworks/testing";

const fakeFactory: SourceFactory = async (kind) => {
  const state: SecretRead =
    kind === "absent"
      ? { kind: "absent" }
      : kind === "failure"
        ? { kind: "failure" }
        : { kind: "values", values: kind === "empty" ? [] : [SECRET] };
  return { source: { read: async () => state } };
};

const fileFactory: SourceFactory = async (kind) => {
  const home = mkdtempSync(join(tmpdir(), "patrol-log-file-"));
  const config = join(home, ".config/patrol");
  mkdirSync(config, { recursive: true });
  if (kind === "empty") writeFileSync(join(config, "secrets.env"), "");
  if (kind === "values") writeFileSync(join(config, "secrets.env"), `TOKEN=${SECRET}\n`);
  if (kind === "failure") writeFileSync(join(config, "secrets.env"), "not a KEY=value line\n");
  return {
    source: new FileSecretSource(home),
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
};

test("the fake source follows the log contract", async () => {
  await assertLogContract(fakeFactory);
});

test("the real file source follows the same log contract", async () => {
  await assertLogContract(fileFactory);
});

test("known values and independent patterns are redacted", () => {
  assertPatternsAndForms();
  expect(SECRET).not.toBe("");
});

test("a file sink never receives the synthetic secret", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-log-sink-"));
  const log = join(home, "log.txt");
  class FileSink implements LogSink {
    write(_stream: Stream, text: string): void {
      appendFileSync(log, text);
    }
  }
  try {
    const logger = await createLogger({
      home,
      source: { read: async () => ({ kind: "values", values: [SECRET] }) },
      sink: new FileSink(),
      withheld: () => {},
    });
    expect(logger.state).toBe("open");
    logger.write("stderr", `error with ${SECRET}\n`);
    expect(readFileSync(log, "utf8")).not.toContain(SECRET);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("HOME empty is closed and the sink stays empty", async () => {
  const sink: string[] = [];
  let withheld = 0;
  const logger = await createLogger({
    home: "",
    source: { read: async () => ({ kind: "values", values: [SECRET] }) },
    sink: { write: (_stream, text) => sink.push(text) },
    withheld: () => {
      withheld += 1;
    },
  });
  expect(logger.state).toBe("closed");
  logger.write("stdout", SECRET);
  expect(sink).toEqual([]);
  expect(withheld).toBe(1);
});

test("a source that throws is closed", async () => {
  let withheld = 0;
  const home = mkdtempSync(join(tmpdir(), "patrol-log-throw-"));
  const logger = await createLogger({
    home,
    source: { read: async () => Promise.reject(new Error("no")) } as SecretSource,
    sink: { write: () => {} },
    withheld: () => {
      withheld += 1;
    },
  });
  expect(logger.state).toBe("closed");
  expect(withheld).toBe(1);
  rmSync(home, { recursive: true, force: true });
});

test("unreadable and dangling secret files are failures, never absent", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-log-fail-"));
  const config = join(home, ".config/patrol");
  mkdirSync(config, { recursive: true });
  const file = join(config, "secrets.env");
  try {
    writeFileSync(file, "TOKEN=value\n");
    if (process.getuid?.() !== 0) {
      chmodSync(file, 0o000);
      expect(await new FileSecretSource(home).read()).toEqual({ kind: "failure" });
      chmodSync(file, 0o600);
    }
    rmSync(file);
    symlinkSync(join(config, "missing"), file);
    expect(await new FileSecretSource(home).read()).toEqual({ kind: "failure" });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a missing or broken HOME is closed", async () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-log-home-"));
  try {
    expect(await new FileSecretSource(join(root, "missing")).read()).toEqual({ kind: "failure" });
    const link = join(root, "broken-home");
    symlinkSync(join(root, "missing-home"), link);
    expect(await new FileSecretSource(link).read()).toEqual({ kind: "failure" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a broken parent link is a failure, never a confirmed absent file", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-log-parent-"));
  try {
    mkdirSync(join(home, ".config"));
    symlinkSync(join(home, "missing"), join(home, ".config/patrol"));
    expect(await new FileSecretSource(home).read()).toEqual({ kind: "failure" });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("a genuinely absent parent is an empty valid list", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-log-absent-"));
  try {
    expect(await new FileSecretSource(home).read()).toEqual({ kind: "absent" });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
