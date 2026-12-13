import { expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createLogger,
  type LogSink,
  MAX_CHARS,
  redact,
  type SecretSource,
  type Stream,
} from "@patrolworks/platform";

export type SourceKind = "absent" | "empty" | "values" | "failure";

export type SourceFactory = (
  kind: SourceKind,
) => Promise<{ source: SecretSource; cleanup?: () => void }>;

class MemorySink implements LogSink {
  readonly entries: { stream: Stream; text: string }[] = [];

  write(stream: Stream, text: string): void {
    this.entries.push({ stream, text });
  }
}

export const SECRET = "sk-test-42-axios";

/** The same assertions must hold for the fake source and for the real file source. */
export async function assertLogContract(factory: SourceFactory): Promise<void> {
  const open = async (kind: SourceKind) => {
    const made = await factory(kind);
    const sink = new MemorySink();
    let withheld = 0;
    // A home this contract owns and never fills: the contract asserts what the logger does with a source, not with
    // a secrets file, so it must not borrow the machine's state (T14).
    const home = mkdtempSync(join(tmpdir(), "patrol-log-contract-"));
    const logger = await createLogger({
      home,
      source: made.source,
      sink,
      withheld: () => {
        withheld += 1;
      },
    });
    return {
      logger,
      sink,
      withheld,
      cleanup: () => {
        made.cleanup?.();
        rmSync(home, { recursive: true, force: true });
      },
    };
  };

  const absent = await open("absent");
  try {
    expect(absent.logger.state).toBe("open");
    absent.logger.write("stdout", "Bearer token-from-pattern\n");
    expect(absent.sink.entries[0]?.text).toBe("Bearer [redacted]\n");
    expect(absent.withheld).toBe(0);
  } finally {
    absent.cleanup?.();
  }

  const empty = await open("empty");
  try {
    expect(empty.logger.state).toBe("open");
    empty.logger.write("stdout", "https://user:password@example.test/x\n");
    expect(empty.sink.entries[0]?.text).not.toContain("password");
    expect(empty.withheld).toBe(0);
  } finally {
    empty.cleanup?.();
  }

  const values = await open("values");
  try {
    expect(values.logger.state).toBe("open");
    const raw = `${SECRET} ${JSON.stringify(SECRET)} ${encodeURIComponent(SECRET)}`;
    values.logger.write("stdout", raw);
    const output = values.sink.entries[0]?.text ?? "";
    expect(output).not.toContain(SECRET);
    expect(output).toContain("[redacted]");
    expect(values.sink.entries).toHaveLength(1);
  } finally {
    values.cleanup?.();
  }

  const truncated = await open("values");
  try {
    expect(truncated.logger.state).toBe("open");
    const fragment = SECRET.slice(0, 4);
    const text = `${"x".repeat(MAX_CHARS - fragment.length)}${SECRET}tail`;
    truncated.logger.write("stdout", text);
    const output = truncated.sink.entries[0]?.text ?? "";
    expect(output.length).toBeLessThanOrEqual(MAX_CHARS);
    expect(output).not.toContain(SECRET);
    // The four characters that fit at the cut must be gone too: redaction ran before truncation.
    expect(output).not.toContain(fragment);
  } finally {
    truncated.cleanup?.();
  }

  const failure = await open("failure");
  try {
    expect(failure.logger.state).toBe("closed");
    failure.logger.write("stdout", SECRET);
    expect(failure.sink.entries).toEqual([]);
    expect(failure.withheld).toBe(1);
  } finally {
    failure.cleanup?.();
  }
}

export function assertPatternsAndForms(): void {
  expect(redact("Bearer abc.defgh\n", [])).toBe("Bearer [redacted]\n");
  expect(redact("https://user:password@example.test/x\n", [])).not.toContain("password");
  expect(redact("-----BEGIN PRIVATE KEY-----\nsecret\n-----END PRIVATE KEY-----", [])).toBe(
    "[redacted]",
  );
  // B1: v0 masked every BEGIN/END block; the PGP label is a credential too.
  const dashes = "-".repeat(5);
  const label = ["PGP", "PRIVATE", "KEY", "BLOCK"].join(" ");
  const pgp = `${dashes}BEGIN ${label}${dashes}\nsecret\n${dashes}END ${label}${dashes}`;
  expect(redact(pgp, [])).toBe("[redacted]");
  const url = encodeURIComponent(SECRET);
  const b64 = Buffer.from(SECRET).toString("base64");
  const text = `${SECRET} ${JSON.stringify(SECRET)} ${url} ${b64} ${b64.replace(/=+$/, "")}`;
  const clean = redact(text, ["", SECRET]);
  expect(clean).not.toContain(SECRET);
  expect(clean).not.toContain(b64);
  expect(clean).not.toContain(url);
}
