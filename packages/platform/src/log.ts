import { REDACTED, redactText } from "./redact.ts";
import type { SecretRead, SecretSource } from "./secrets.ts";

export type Stream = "stdout" | "stderr";

export interface LogSink {
  write(stream: Stream, text: string): void;
}

export const MAX_CHARS = 8192;

export type Logger =
  | { state: "open"; write(stream: Stream, text: string): void }
  | { state: "closed"; write(stream: Stream, text: string): void };

const forms = (secret: string): string[] => {
  const encoded = encodeURIComponent(secret);
  const padded = Buffer.from(secret, "utf8").toString("base64");
  return [
    secret,
    JSON.stringify(secret).slice(1, -1),
    encoded,
    padded,
    padded.replace(/=+$/, ""),
  ].filter((value) => value.length > 0);
};

/** Redacts the whole text before any truncation: known values in every form, then independent patterns. */
export function redact(text: string, secrets: readonly string[]): string {
  let clean = text;
  const known = [...new Set(secrets.filter((value) => value.length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  for (const secret of known) {
    for (const form of forms(secret).sort((a, b) => b.length - a.length)) {
      clean = clean.split(form).join(REDACTED);
    }
  }
  // The family policy (ported from the predecessors) masks the credential shapes the known values cannot name.
  return redactText(clean);
}

/** Redact first, truncate second. A secret crossing the cut is already gone. */
export function redactAndTrim(text: string, secrets: readonly string[], max = MAX_CHARS): string {
  const clean = redact(text, secrets);
  return clean.length > max ? clean.slice(0, max) : clean;
}

export async function createLogger(options: {
  home: string;
  source: SecretSource;
  sink: LogSink;
  withheld: () => void;
  maxChars?: number;
}): Promise<Logger> {
  if (options.home.trim() === "") {
    options.withheld();
    return { state: "closed", write() {} };
  }
  let read: SecretRead;
  try {
    read = await options.source.read();
  } catch {
    read = { kind: "failure" };
  }
  if (read.kind === "failure") {
    options.withheld();
    return { state: "closed", write() {} };
  }
  const values = read.kind === "values" ? read.values : [];
  return {
    state: "open",
    write(stream, text) {
      options.sink.write(stream, redactAndTrim(text, values, options.maxChars));
    },
  };
}
