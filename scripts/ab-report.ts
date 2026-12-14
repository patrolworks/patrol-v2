/**
 * The A5 A/B report run (the operator's entry): ten cases, two arms, three runs — the sixty calls the line budgets —
 * scored blind by `test/support/ab/scorer.ts` and decided by `test/support/ab/runner.ts` against the registered
 * threshold.
 *
 * The port here is the real Claude adapter on the reviewer persona of each arm: arm A is the frozen baseline
 * (`test/support/ab/arms/a.md`, the reviewer before the lessons), arm B is `content/personas/reviewer`. Each case is a
 * one-commit repository; each call is one sandbox with `.patrol/task.json`, the inputs and the whole rubric, exactly
 * as the loop stages them, and the turn's answer is `.patrol/result.json`.
 *
 * Usage: PATROL_CLAUDE_BIN=... PATROL_CLAUDE_TOKEN_FILE=... bun scripts/ab-report.ts --out report.json
 * It refuses with a typed line when either variable is absent; it makes no call before that.
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { sha256Hex, type TaskEnvelope } from "@patrolworks/kernel";
import {
  ClaudeAdapter,
  type HarnessAdapter,
  type HarnessCommand,
  LocalWorktree,
  loadRubric,
  rubricRules,
} from "@patrolworks/orchestrator";
import {
  checkoutGitEnv,
  RealProcessPort,
  readPrivateFile,
  recordOptIn,
  systemClock,
} from "@patrolworks/platform";
import { type AbCase, CASES, caseInputs } from "../test/support/ab/cases.ts";
import {
  type AbReport,
  type Arm,
  decisionCases,
  type Instrument,
  plan,
  preflight,
  RUNS,
  report,
  run,
  THRESHOLD,
} from "../test/support/ab/runner.ts";

const ROOT = resolve(import.meta.dir, "..");
const BASELINE = join(ROOT, "test", "support", "ab", "arms", "a.md");
const CANDIDATE = join(ROOT, "content", "personas", "reviewer", "agents", "reviewer.md");
const RUBRIC = join(ROOT, "content", "rubrics", "review");
const DEADLINE_MS = 180_000;

export type AbOptions = {
  binary: string | undefined;
  tokenFile: string | undefined;
  out: string;
  /** The promotion decision's set (the four held-out cases and the control); otherwise the full ten. */
  heldOut?: boolean;
  /** The model both arms run on (`--model`); the threshold holds for the measured model, recorded with it. */
  model?: string;
};

export type AbRun = { refusal: string } | { report: AbReport; out: string };

const git = (cwd: string, args: readonly string[], home: string): string => {
  const done = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: checkoutGitEnv(home),
  });
  if (done.status !== 0) throw new Error(`git ${args.join(" ")}: ${done.stderr}`);
  return done.stdout.trim();
};

/** One commit carrying the case's tree, so the sandbox can be created from it and has no history to read. */
function caseRepo(item: AbCase, home: string): { repo: string; base: string; root: string } {
  const repo = mkdtempSync(join(tmpdir(), `patrol-ab-${item.id}-`));
  git(repo, ["init", "-q", "-b", "main"], home);
  git(repo, ["config", "user.email", "ab@example.invalid"], home);
  git(repo, ["config", "user.name", "ab"], home);
  for (const [path, text] of Object.entries(item.files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
  git(repo, ["add", "-A"], home);
  git(repo, ["commit", "-qm", `case ${item.id}`], home);
  return {
    repo,
    base: git(repo, ["rev-parse", "HEAD"], home),
    root: git(repo, ["rev-list", "--max-parents=0", "HEAD"], home),
  };
}

/** The token usage the CLI reports in its JSON line, when it reports one; 0 keeps the report honest. */
export function usageOf(log: string): number {
  let tokens = 0;
  for (const line of log.split("\n")) {
    const text = line.trim();
    if (!text.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(text) as {
        usage?: { input_tokens?: unknown; output_tokens?: unknown };
      };
      const input = parsed.usage?.input_tokens;
      const output = parsed.usage?.output_tokens;
      if (typeof input === "number") tokens += input;
      if (typeof output === "number") tokens += output;
    } catch {
      // A log line that is not JSON is the answer's own text; the loop already judged the result file.
    }
  }
  return tokens;
}

/** The model both arms share, added to the command when one is named; never different per arm. */
export function withModel(command: HarnessCommand, model: string): HarnessCommand {
  if (model.trim() === "") return command;
  return { argv: [...command.argv, "--model", model], env: command.env };
}

/** The adapter's command with the model and the CLI's JSON envelope, so the report has the usage it records. */
const withUsage = (adapter: HarnessAdapter, model: string): HarnessAdapter => ({
  name: `${adapter.name}-ab`,
  version: () => adapter.version(),
  command: async (task): Promise<HarnessCommand> => {
    const command = withModel(await adapter.command(task), model);
    return { argv: [...command.argv, "--output-format", "json"], env: command.env };
  },
});

/**
 * The provenance the report records: the repository commit and package version the instrument runs from, and the UTC
 * time of the run. A directory that is not a git checkout keeps `head: null`; a missing package.json keeps the
 * version empty; the report is still written with what was proven.
 */
export function instrumentOf(repo: string = ROOT, now: () => Date = () => new Date()): Instrument {
  let head: string | null = null;
  const rev = spawnSync("git", ["-C", repo, "rev-parse", "HEAD"], {
    encoding: "utf8",
    env: checkoutGitEnv(process.env.HOME ?? ""),
  });
  const sha = (rev.stdout ?? "").trim();
  if (rev.status === 0 && /^[0-9a-f]{40}$/.test(sha)) head = sha;
  let version = "";
  try {
    const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as {
      version?: unknown;
    };
    if (typeof pkg.version === "string") version = pkg.version;
  } catch {
    // No package.json: the commit and the time still name the run.
  }
  return { head, version, at: now().toISOString() };
}

/**
 * Reads the call's result file. An absent or unreadable result is carried as a missing answer, never thrown, so the
 * scorer can type it as `missing/empty` instead of a parse error.
 */
export async function captureAnswer(
  read: () => Promise<Uint8Array>,
): Promise<{ answer: string; missing: boolean }> {
  try {
    return { answer: new TextDecoder().decode(await read()), missing: false };
  } catch {
    return { answer: "", missing: true };
  }
}

export type StagedInput = readonly [kind: string, filename: string, text: string];

/** The producer outputs as the loop stages them: `.patrol/inputs/<kind>/<file>`. */
export const STAGED_INPUTS = (inputs: Record<string, string>): readonly StagedInput[] => [
  ["brief", "brief.md", inputs.brief ?? ""],
  ["spec", "spec.md", inputs.spec ?? ""],
  ["plan", "plan.md", inputs.plan ?? ""],
  ["patch", "changes.patch.txt", inputs.patch ?? ""],
  ["build-report", "build-report.md", inputs["build-report"] ?? ""],
];

export const stage = (kind: string, filename: string): string =>
  `.patrol/inputs/${kind}/${filename}`;

/**
 * One review task. The profile name is the persona's own ("reviewer") for both arms: the arm's identity never reaches
 * the sandbox, so a reviewer cannot read it out of `.patrol/task.json` (the blinding rule).
 */
export function reviewTask(
  call: { caseId: string; label: string; run: number },
  arm: Arm,
  base: string,
  staged: readonly StagedInput[],
): TaskEnvelope {
  const brief = staged.find(([kind]) => kind === "brief")?.[2] ?? "";
  return {
    schema_version: 1,
    execution_id: `ab-${call.caseId}-${call.label}-${call.run}`,
    card_id: `ab-${call.caseId}`,
    generation: 1,
    stage: "build-review",
    attempt: call.run,
    candidate: "B",
    issue: { number: 0, snapshot_sha256: sha256Hex(new TextEncoder().encode(brief)) },
    repository: { base_sha: base, expected_head_sha: base },
    profile: { name: "reviewer", sha256: arm.digest },
    inputs: staged.map(([kind, filename, text]) => ({
      kind,
      id: filename,
      sha256: sha256Hex(new TextEncoder().encode(text)),
    })),
    feedback: [],
    limits: { deadline_seconds: Math.ceil(DEADLINE_MS / 1000) },
  };
}

/** One child of the operator's harness: stdout captured (the usage line), its own private HOME, one group. */
export async function spawnTurn(input: {
  command: HarnessCommand;
  cwd: string;
  home: string;
  deadlineMs: number;
}): Promise<{ stdout: string; exitCode: number | null }> {
  mkdirSync(input.home, { recursive: true, mode: 0o700 });
  const [binary, ...args] = input.command.argv;
  if (binary === undefined) throw new Error("the harness command is empty");
  const child = spawn(binary, args, {
    cwd: input.cwd,
    env: { ...input.command.env, HOME: input.home, PATH: process.env.PATH ?? "" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const timer = setTimeout(() => {
    if (child.pid !== undefined) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // The group is already gone.
      }
    }
  }, input.deadlineMs);
  const exitCode = await new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });
  clearTimeout(timer);
  if (exitCode === null && stderr.trim() !== "")
    throw new Error(`the harness did not start: ${stderr.split("\n")[0] ?? ""}`);
  return { stdout, exitCode };
}

export async function abReport(options: AbOptions): Promise<AbRun> {
  const binary = options.binary?.trim() ?? "";
  const tokenFile = options.tokenFile?.trim() ?? "";
  if (binary === "" || tokenFile === "")
    return {
      refusal: "the A/B needs PATROL_CLAUDE_BIN and PATROL_CLAUDE_TOKEN_FILE; no call was made",
    };
  const token = await readPrivateFile(tokenFile);
  if (token.kind !== "ok")
    return { refusal: `the claude token file is ${token.kind}; no call was made` };
  const rubric = await loadRubric(RUBRIC);
  if (rubric.kind !== "ok")
    return { refusal: `the review rubric is ${rubric.kind}; no call was made` };
  const rules = rubricRules(rubric.rubric);
  const model = options.model?.trim() ?? "";
  const armText = (path: string): string => readFileSync(path, "utf8");
  const baseline = armText(BASELINE);
  const candidate = armText(CANDIDATE);
  const arms: readonly Arm[] = [
    // The name is opaque on purpose: the sandbox and the adapter carry "reviewer" for both arms, never the arm's
    // identity. Only the label (A/B) and the digest tell them apart in the harness's own report.
    {
      label: "A",
      name: "reviewer",
      digest: sha256Hex(new TextEncoder().encode(baseline)),
      text: baseline,
    },
    {
      label: "B",
      name: "reviewer",
      digest: sha256Hex(new TextEncoder().encode(candidate)),
      text: candidate,
    },
  ];
  // The lead's decision (15/12): the promotion uses the held-out four and the control — thirty calls — and the
  // learned five are memory, out of the decision and recorded as such.
  const cases = options.heldOut === true ? decisionCases(CASES) : CASES;
  const memory = CASES.filter((item) => !cases.includes(item)).map((item) => item.id);
  const note =
    options.heldOut === true
      ? "lead decision (15/12): the promotion uses the four held-out cases and the clean control (30 calls); the learned five measure memory and are out of the decision"
      : "the full harness: ten cases x two arms x three runs (60 calls)";
  const first = cases[0];
  if (first === undefined) return { refusal: "the decision set is empty; no call was made" };
  const prompts = [
    JSON.stringify(rubric.rubric.document),
    baseline,
    candidate,
    ...arms.map((arm) =>
      JSON.stringify(
        reviewTask(
          { caseId: first.id, label: arm.label, run: 1 },
          arm,
          "0".repeat(40),
          STAGED_INPUTS(caseInputs(first)),
        ),
      ),
    ),
  ];
  const checked = preflight({ cases, arms, threshold: THRESHOLD, prompts, inputsOf: caseInputs });
  if (!checked.ok) return { refusal: `preflight: ${checked.reason}; no call was made` };
  const home = mkdtempSync(join(tmpdir(), "patrol-ab-home-"));
  const workRoot = mkdtempSync(join(tmpdir(), "patrol-ab-work-"));
  const repos: {
    item: AbCase;
    repo: string;
    base: string;
    runtimes: Map<string, LocalWorktree>;
    harnesses: Map<string, HarnessAdapter>;
  }[] = [];
  try {
    for (const item of cases) {
      const built = caseRepo(item, home);
      recordOptIn(home, built.repo, built.root);
      const runtimes = new Map<string, LocalWorktree>();
      const harnesses = new Map<string, HarnessAdapter>();
      for (const arm of arms) {
        const harness = withUsage(
          new ClaudeAdapter({
            binary,
            tokenFile,
            persona: { name: arm.name, text: arm.text, digest: `sha256:${arm.digest}` },
            clock: systemClock,
          }),
          model,
        );
        harnesses.set(arm.label, harness);
        runtimes.set(
          arm.label,
          new LocalWorktree({
            home,
            repo: built.repo,
            baseSha: built.base,
            harness,
            clock: systemClock,
            process: new RealProcessPort(),
            rootDir: workRoot,
            stopBudgetMs: 5_000,
          }),
        );
      }
      repos.push({ item, repo: built.repo, base: built.base, runtimes, harnesses });
    }
    const byId = new Map(repos.map((entry) => [entry.item.id, entry]));
    const records = await run(plan(cases, arms), arms, async (call, arm) => {
      const entry = byId.get(call.caseId);
      const runtime = entry?.runtimes.get(arm.label);
      const harness = entry?.harnesses.get(arm.label);
      if (entry === undefined || runtime === undefined || harness === undefined)
        throw new Error(`no runtime for ${call.caseId}/${arm.label}`);
      const inputs = caseInputs(entry.item);
      const staged = STAGED_INPUTS(inputs);
      const task = reviewTask(call, arm, entry.base, staged);
      const sandbox = `ab-${call.caseId}-${arm.label}-${call.run}`;
      await runtime.create({ name: sandbox, repo: entry.repo, baseSha: entry.base });
      try {
        await runtime.putFile(
          sandbox,
          ".patrol/task.json",
          new TextEncoder().encode(JSON.stringify(task)),
        );
        for (const [kind, filename, text] of staged)
          await runtime.putFile(sandbox, stage(kind, filename), new TextEncoder().encode(text));
        await runtime.putFile(
          sandbox,
          ".patrol/rubric.json",
          new TextEncoder().encode(JSON.stringify(rubric.rubric.document)),
        );
        const turn = await spawnTurn({
          command: await harness.command(task),
          cwd: runtime.workspace(sandbox),
          home: join(home, `turn-${sandbox}`),
          deadlineMs: DEADLINE_MS,
        });
        const captured = await captureAnswer(() =>
          runtime.getFile(sandbox, ".patrol/result.json", 4_000_000),
        );
        return {
          answer: captured.answer,
          missing: captured.missing,
          task,
          tokens: usageOf(turn.stdout),
        };
      } finally {
        await runtime.destroy(sandbox);
      }
    });
    const result = report(
      cases,
      arms,
      records,
      rules,
      THRESHOLD,
      RUNS,
      note,
      memory,
      model,
      instrumentOf(),
    );
    writeFileSync(options.out, `${JSON.stringify(result, null, 2)}\n`);
    return { report: result, out: options.out };
  } finally {
    for (const entry of repos) rmSync(entry.repo, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
    rmSync(workRoot, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const outAt = process.argv.indexOf("--out");
  const out = outAt === -1 ? "" : (process.argv[outAt + 1] ?? "");
  const modelAt = process.argv.indexOf("--model");
  const model = modelAt === -1 ? "" : (process.argv[modelAt + 1] ?? "");
  if (out === "") {
    process.stderr.write(
      "usage: PATROL_CLAUDE_BIN=... PATROL_CLAUDE_TOKEN_FILE=... bun scripts/ab-report.ts [--held-out] [--model haiku] --out report.json\n",
    );
    process.exit(2);
  }
  const result = await abReport({
    binary: process.env.PATROL_CLAUDE_BIN,
    tokenFile: process.env.PATROL_CLAUDE_TOKEN_FILE,
    out,
    heldOut: process.argv.includes("--held-out"),
    model,
  });
  if ("refusal" in result) {
    process.stderr.write(`${result.refusal}\n`);
    process.exit(2);
  }
  process.stdout.write(
    `${result.report.verdict}: ${result.report.reason} (${result.report.calls} calls, model ${result.report.model || "default"})\n`,
  );
}
