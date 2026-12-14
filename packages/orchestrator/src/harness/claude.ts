import { accessSync, constants, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXPECTED_OUTPUTS, isReview, type TaskEnvelope } from "@patrolworks/kernel";
import { type Clock, readPrivateFile, UNIT_PATH } from "@patrolworks/platform";
import { type HarnessAdapter, type HarnessCommand, HarnessRefusal } from "./port.ts";

/**
 * The explicit Claude permission set: read and edit the worktree and run the repository's checks; git is read-only
 * because the loop commits; no network tool and no push. There is no bypass flag (A7, A21).
 */
export const CLAUDE_ALLOWED_TOOLS =
  "Read,Edit,Write,Glob,Grep,Bash(git status:*),Bash(git diff:*),Bash(git log:*),Bash(git show:*),Bash(git rev-parse:*),Bash(bun run check:*),Bash(bun test:*),Bash(bun run typecheck:*)";
export const CLAUDE_DISALLOWED_TOOLS = "WebFetch,WebSearch,Bash(git push:*)";
/** The two flags that keep a target repository's own settings and MCP servers out of the turn. */
export const CLAUDE_SETTINGS_FLAGS = ["--setting-sources", "user", "--strict-mcp-config"] as const;

export type ClaudeAdapterOptions = {
  /** The absolute path of the `claude` executable; a symlink is resolved to its real file. */
  binary: string;
  /** The operator's token file; read at dispatch, `0600`, ancestors proven. */
  tokenFile: string;
  persona: { name: string; text: string; digest: string };
  /** The injected clock bounds the version probe (the adapter reads no process clock). */
  clock: Clock;
  /** The version probe's bound; a probe that hangs is a typed refusal, not a silent empty version. */
  versionTimeoutMs?: number;
};

/** The result shape the kernel accepts for a stage; the prompt and the repair message use the same text. */
export function resultShape(stage: TaskEnvelope["stage"]): string {
  return isReview(stage)
    ? 'scoreResult: schema_version 1, execution_id, stage, summary, observed_head_sha, inputs, status (scored|blocked), candidate, rubric_sha256, categories {"<category>": {"score": 0-4, "evidence": "..."}} (exactly the rubric\'s category ids; a category scored 2 or less needs a finding in that same category), findings [{"severity": "blocking|major|minor", "category": "<category>", "summary": "...", "location": "path:line"}] (candidate and inputs copied from .patrol/task.json)'
    : 'producerResult: schema_version 1, execution_id, stage, summary, observed_head_sha, inputs, status (succeeded|blocked), outputs [{"kind": "<kind>", "filename": "<file>"}], scope ["..."]';
}

/** The stage contract the adapter's prompt carries; where it disagrees with the persona, it wins. */
export function stagePrompt(task: TaskEnvelope): string {
  const outputs = isReview(task.stage)
    ? "Write no repository output: the review result is the turn's output."
    : `Write exactly these outputs at the repository root: ${Object.entries(
        EXPECTED_OUTPUTS[task.stage],
      )
        .map(([kind, filename]) => `${kind} -> ${filename}`)
        .join(", ")}.`;
  const schema = resultShape(task.stage);
  const reviewContract = isReview(task.stage)
    ? [
        "Copy execution_id, stage, candidate and inputs from .patrol/task.json unchanged.",
        "categories must carry exactly the rubric's category ids: every one of them, and no other key.",
        "A category scored 2 or less needs a finding in that same category, and every finding carries a location of the form path:line.",
      ]
    : [];
  return [
    `You execute one stage of a card: stage ${task.stage}, attempt ${task.attempt}, candidate ${task.candidate}.`,
    "Read .patrol/task.json and the files under .patrol/inputs/ before you act.",
    outputs,
    "End by writing .patrol/result.json as a JSON object with the kernel schema:",
    schema,
    `It must carry execution_id ${JSON.stringify(task.execution_id)} and the same inputs as the task.`,
    ...reviewContract,
    "For observed_head_sha run `git rev-parse HEAD` and write that 40-hex value.",
    "If .patrol/repair.json exists, the kernel refused the previous result: read its message and expected shape and write a corrected .patrol/result.json.",
    "One stage per turn. Do not open a pull request, do not push, do not use the network.",
    "Where these stage instructions differ from the persona, these instructions win.",
  ].join("\n");
}

/** The proof that the configured binary is an executable regular file; a symlink is resolved, a directory is not. */
function proveBinary(path: string): string {
  if (!path.startsWith("/"))
    throw new HarnessRefusal("the claude binary path is not absolute", "binary");
  let real: string;
  try {
    real = realpathSync(path);
  } catch (error) {
    throw new HarnessRefusal("the claude binary does not exist", "binary", { cause: error });
  }
  let info: ReturnType<typeof statSync>;
  try {
    info = statSync(real);
    accessSync(real, constants.X_OK);
  } catch (error) {
    throw new HarnessRefusal("the claude binary is not executable", "binary", { cause: error });
  }
  if (!info.isFile()) throw new HarnessRefusal("the claude binary is not a regular file", "binary");
  return real;
}

/** The Claude adapter: argv, the explicit environment including the M6 credential, and the version probe. */
export class ClaudeAdapter implements HarnessAdapter {
  readonly name = "claude";
  private readonly binary: string;
  private readonly timeoutMs: number;
  private cachedVersion: string | null = null;

  constructor(private readonly options: ClaudeAdapterOptions) {
    this.binary = proveBinary(options.binary);
    this.timeoutMs = options.versionTimeoutMs ?? 5_000;
  }

  async command(_task: TaskEnvelope): Promise<HarnessCommand> {
    const task = _task;
    const token = await readPrivateFile(this.options.tokenFile);
    if (token.kind !== "ok")
      throw new HarnessRefusal(`the claude token file is ${token.kind}`, "token");
    const argv = [
      this.binary,
      "-p",
      stagePrompt(task),
      "--permission-mode",
      "acceptEdits",
      "--allowedTools",
      CLAUDE_ALLOWED_TOOLS,
      "--disallowedTools",
      CLAUDE_DISALLOWED_TOOLS,
      ...CLAUDE_SETTINGS_FLAGS,
      "--append-system-prompt",
      this.options.persona.text,
    ];
    const env = {
      // The one credential, in this child's environment only; never argv, a file, a log or an error (A7, A10).
      CLAUDE_CODE_OAUTH_TOKEN: token.value,
      // The harness's git must not read the operator's global/system configuration (C1).
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    };
    return { argv, env };
  }

  /**
   * `claude --version` with a minimal environment and no credential. One absolute deadline bounds the spawn, the
   * exit, the stdout read and the teardown; a probe that does not end after SIGKILL is a typed refusal (R1).
   */
  async version(): Promise<string> {
    if (this.cachedVersion !== null) return this.cachedVersion;
    let home: string;
    try {
      home = mkdtempSync(join(tmpdir(), "patrol-claude-version-"));
    } catch (error) {
      throw new HarnessRefusal("the claude version home could not be created", "version", {
        cause: error,
      });
    }
    try {
      let child: ReturnType<typeof Bun.spawn>;
      try {
        child = Bun.spawn([this.binary, "--version"], {
          env: { PATH: UNIT_PATH, HOME: home },
          stdout: "pipe",
          stderr: "pipe",
          stdin: "ignore",
        });
      } catch (error) {
        throw new HarnessRefusal("the claude version probe could not start", "version", {
          cause: error,
        });
      }
      const deadline = this.options.clock.now() + this.timeoutMs;
      const left = (): number => Math.max(0, deadline - this.options.clock.now());
      const outcome = await Promise.race([
        child.exited.then((code) => ({ kind: "exit" as const, code })),
        this.options.clock.sleep(left()).then(() => ({ kind: "timeout" as const })),
      ]);
      if (outcome.kind === "timeout") {
        try {
          child.kill("SIGKILL");
        } catch (error) {
          // The child may already be gone; the confirmed end below is the proof, not the kill call.
          void error;
        }
        const ended = await Promise.race([
          child.exited.then(() => true),
          this.options.clock.sleep(1_000).then(() => false),
        ]);
        throw new HarnessRefusal(
          ended
            ? "the claude version probe timed out"
            : "the claude version probe did not end after SIGKILL",
          "version",
        );
      }
      const stream = child.stdout;
      if (!(stream instanceof ReadableStream))
        throw new HarnessRefusal("the claude version output is not readable", "version");
      const read = await Promise.race([
        new Response(stream).text().then((value) => ({ kind: "text" as const, value })),
        this.options.clock.sleep(left()).then(() => ({ kind: "timeout" as const })),
      ]);
      if (read.kind === "timeout") {
        try {
          child.kill("SIGKILL");
        } catch (error) {
          // The leader already exited; the output stream is what overran the budget.
          void error;
        }
        throw new HarnessRefusal(
          "the claude version output did not close within the probe budget",
          "version",
        );
      }
      const value = read.value.trim();
      if (outcome.code !== 0 || value === "")
        throw new HarnessRefusal("the claude version probe failed", "version");
      this.cachedVersion = value;
      return value;
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
}
