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
import { spawnSync } from "node:child_process";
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
import { RealProcessPort, readPrivateFile, recordOptIn, systemClock } from "@patrolworks/platform";
import { type AbCase, CASES } from "../test/support/ab/cases.ts";
import {
  type AbReport,
  type Arm,
  plan,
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
};

export type AbRun = { refusal: string } | { report: AbReport; out: string };

const git = (cwd: string, args: readonly string[], home: string): string => {
  const done = spawnSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: home },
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

/** The adapter's command with the CLI's JSON envelope, so the turn log carries the usage the report records. */
const withUsage = (adapter: HarnessAdapter): HarnessAdapter => ({
  name: `${adapter.name}-ab`,
  version: () => adapter.version(),
  command: async (task): Promise<HarnessCommand> => {
    const command = await adapter.command(task);
    return { argv: [...command.argv, "--output-format", "json"], env: command.env };
  },
});

const readCase = (item: AbCase): Record<string, string> => {
  const card = Object.entries(item.files).find(([path]) => path.startsWith("cards/"));
  return {
    brief: card?.[1] ?? `# Card\n\n${item.defect}\n`,
    spec: item.files["spec.md"] ?? "",
    plan: item.files["plan.md"] ?? "",
    patch: item.files["changes.patch.txt"] ?? "",
    "build-report": item.files["build-report.md"] ?? "",
  };
};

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
  const armText = (path: string): string => readFileSync(path, "utf8");
  const baseline = armText(BASELINE);
  const candidate = armText(CANDIDATE);
  const arms: readonly Arm[] = [
    {
      label: "A",
      name: "reviewer-baseline",
      digest: sha256Hex(new TextEncoder().encode(baseline)),
      text: baseline,
    },
    {
      label: "B",
      name: "reviewer-candidate",
      digest: sha256Hex(new TextEncoder().encode(candidate)),
      text: candidate,
    },
  ];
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
    for (const item of CASES) {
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
    const records = await run(plan(CASES, arms), arms, async (call, arm) => {
      const entry = byId.get(call.caseId);
      const runtime = entry?.runtimes.get(arm.label);
      const harness = entry?.harnesses.get(arm.label);
      if (entry === undefined || runtime === undefined || harness === undefined)
        throw new Error(`no runtime for ${call.caseId}/${arm.label}`);
      const inputs = readCase(entry.item);
      const stage = (kind: string, filename: string): string =>
        `.patrol/inputs/${kind}/${filename}`;
      const staged = [
        ["brief", "brief.md", inputs.brief],
        ["spec", "spec.md", inputs.spec],
        ["plan", "plan.md", inputs.plan],
        ["patch", "changes.patch.txt", inputs.patch],
        ["build-report", "build-report.md", inputs["build-report"]],
      ] as const;
      const task: TaskEnvelope = {
        schema_version: 1,
        execution_id: `ab-${call.caseId}-${arm.label}-${call.run}`,
        card_id: `ab-${call.caseId}`,
        generation: 1,
        stage: "build-review",
        attempt: call.run,
        candidate: "B",
        issue: {
          number: 0,
          snapshot_sha256: sha256Hex(new TextEncoder().encode(inputs.brief)),
        },
        repository: { base_sha: entry.base, expected_head_sha: entry.base },
        profile: { name: arm.name, sha256: arm.digest },
        inputs: staged.map(([kind, filename, text]) => ({
          kind,
          id: filename,
          sha256: sha256Hex(new TextEncoder().encode(text)),
        })),
        feedback: [],
        limits: { deadline_seconds: Math.ceil(DEADLINE_MS / 1000) },
      };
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
        const command = await harness.command(task);
        await runtime.startTurn(sandbox, "turn", command, DEADLINE_MS);
        const started = Date.now();
        for (;;) {
          const state = await runtime.turnState(sandbox, "turn");
          if (state.state === "exited" || state.timed_out) break;
          if (Date.now() > started + DEADLINE_MS + 5_000) {
            await runtime.stopTurn(sandbox, "turn");
            break;
          }
          await Bun.sleep(500);
        }
        let answer = "";
        try {
          answer = new TextDecoder().decode(
            await runtime.getFile(sandbox, ".patrol/result.json", 4_000_000),
          );
        } catch {
          // No result file: the call is recorded with an empty answer, and the scorer invalidates the arm.
        }
        const log = new TextDecoder().decode(
          await runtime.getFile(sandbox, ".patrol/turn.log", 4_000_000),
        );
        return { answer, task, tokens: usageOf(log) };
      } finally {
        await runtime.destroy(sandbox);
      }
    });
    const result = report(CASES, arms, records, rules, THRESHOLD, RUNS);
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
  if (out === "") {
    process.stderr.write(
      "usage: PATROL_CLAUDE_BIN=... PATROL_CLAUDE_TOKEN_FILE=... bun scripts/ab-report.ts --out report.json\n",
    );
    process.exit(2);
  }
  const result = await abReport({
    binary: process.env.PATROL_CLAUDE_BIN,
    tokenFile: process.env.PATROL_CLAUDE_TOKEN_FILE,
    out,
  });
  if ("refusal" in result) {
    process.stderr.write(`${result.refusal}\n`);
    process.exit(2);
  }
  process.stdout.write(
    `${result.report.verdict}: ${result.report.reason} (${result.report.calls} calls)\n`,
  );
}
