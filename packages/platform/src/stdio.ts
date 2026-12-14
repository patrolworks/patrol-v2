import type { LogSink, Stream } from "./log.ts";

/** Static messages are the only bootstrap output allowed outside the logger. They are literal on purpose. */
export const USAGE = `Usage: patrol [--help | --version]

Patrol is the orchestration core for development flows.

Commands:
  config check [--file PATH]  Validate a patrol.yaml file.
  doctor                      Report the typed status of this installation.
  trust <repo>                Record the operator's opt-in for a checkout (0600, atomic).
  trust --revoke <repo>       Remove that record. Nothing else writes it.
  board                       The cards, read from the API. Needs PATROL_API_PORT.
  show <card>                 One card, read from the API. Needs PATROL_API_PORT.

Options:
  --help     Print this help.
  --version  Print the version from package.json.
`;

export const INVALID_ARGUMENTS = "patrol: invalid arguments";

/** The only line written when the secret source cannot be read. It never carries a value. */
export const WITHHELD = "output withheld: secrets unavailable";

export function writeUsage(sink: LogSink): void {
  sink.write("stdout", USAGE);
}

export function writeInvalidArguments(sink: LogSink): void {
  sink.write("stderr", `${INVALID_ARGUMENTS}\n\n${USAGE}`);
}

export function writeWithheld(sink: LogSink): void {
  sink.write("stderr", `${WITHHELD}\n`);
}

/** The production sink. All redacted command output goes through it. */
export class ConsoleSink implements LogSink {
  write(stream: Stream, text: string): void {
    if (stream === "stdout") process.stdout.write(text);
    else process.stderr.write(text);
  }
}
