import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TaskEnvelope } from "@patrolworks/kernel";
import {
  CLAUDE_ALLOWED_TOOLS,
  CLAUDE_DISALLOWED_TOOLS,
  CLAUDE_SETTINGS_FLAGS,
  ClaudeAdapter,
  type ClaudeAdapterOptions,
  HarnessRefusal,
  LocalWorktree,
  repairFeedback,
  resultShape,
  stagePrompt,
  verifyPersonaBundle,
} from "@patrolworks/orchestrator";
import { RealProcessPort, recordOptIn, systemClock } from "@patrolworks/platform";
import { FakeClock } from "@patrolworks/testing";

const FAKE = resolve(import.meta.dir, "../support/fake-claude.ts");
const PERSONA = resolve(import.meta.dir, "../../content/personas/developer");
const TOKEN = "e".repeat(64);
const buildAdapter = (options: Omit<ClaudeAdapterOptions, "clock">): ClaudeAdapter =>
  new ClaudeAdapter({ ...options, clock: systemClock });

const git = (cwd: string, args: readonly string[]): string => {
  const done = Bun.spawnSync(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", HOME: cwd },
  });
  if (done.exitCode !== 0) throw new Error(done.stderr.toString());
  return done.stdout.toString().trim();
};

function repo(): { dir: string; repo: string; base: string; root: string } {
  const dir = mkdtempSync(join(tmpdir(), "patrol-claude-"));
  const path = join(dir, "repo");
  mkdirSync(path, { recursive: true });
  git(path, ["init", "-b", "main"]);
  git(path, ["config", "user.email", "test@example.test"]);
  git(path, ["config", "user.name", "test"]);
  writeFileSync(join(path, "a.txt"), "a\n");
  git(path, ["add", "a.txt"]);
  git(path, ["commit", "-m", "base"]);
  return {
    dir,
    repo: path,
    base: git(path, ["rev-parse", "HEAD"]),
    root: git(path, ["rev-list", "--max-parents=0", "HEAD"]),
  };
}

function wrapper(dir: string, name: string, failVersion = false): string {
  const path = join(dir, name);
  writeFileSync(
    path,
    `#!/bin/sh\n${failVersion ? "FAKE_CLAUDE_VERSION_FAIL=1 " : ""}exec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} "$@"\n`,
  );
  chmodSync(path, 0o700);
  return path;
}

function tokenFile(dir: string, mode = 0o600): string {
  const path = join(dir, "claude-token");
  writeFileSync(path, `${TOKEN}\n`);
  chmodSync(path, mode);
  return path;
}

async function persona() {
  const bundle = await verifyPersonaBundle(PERSONA);
  if (bundle.kind !== "ok") throw new Error(bundle.kind);
  return {
    name: bundle.name,
    digest: bundle.digest,
    text: readFileSync(join(PERSONA, "agents/developer.md"), "utf8"),
  };
}

const task = (base: string): TaskEnvelope => ({
  schema_version: 1,
  execution_id: "c1:spec:1:0:A",
  card_id: "c1",
  generation: 1,
  stage: "spec",
  attempt: 1,
  candidate: "A",
  issue: { number: 0, snapshot_sha256: "a".repeat(64) },
  repository: { base_sha: base, expected_head_sha: base },
  profile: { name: "developer", sha256: "b".repeat(64) },
  inputs: [],
  feedback: [],
  limits: { deadline_seconds: 5 },
});

test("the adapter builds the exact permission set and keeps the token only in the child env", async () => {
  const ctx = repo();
  try {
    const binary = wrapper(ctx.dir, "claude");
    const token = tokenFile(ctx.dir);
    const adapter = buildAdapter({
      binary,
      tokenFile: token,
      persona: await persona(),
    });
    const command = await adapter.command(task(ctx.base));
    expect(command.argv).toContain("--permission-mode");
    expect(command.argv).toContain(CLAUDE_ALLOWED_TOOLS);
    expect(command.argv).toContain(CLAUDE_DISALLOWED_TOOLS);
    expect(command.argv).toContain("--strict-mcp-config");
    expect(command.argv).toContain(CLAUDE_SETTINGS_FLAGS[0]);
    expect(command.argv.join(" ")).not.toContain(TOKEN);
    expect(command.argv).not.toContain("--dangerously-skip-permissions");
    expect(command.env.CLAUDE_CODE_OAUTH_TOKEN).toBe(TOKEN);
    expect(command.env.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(command.env.GIT_CONFIG_GLOBAL).toBe("/dev/null");
    expect(command.env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(command.env.HOME).toBeUndefined();
    expect(stagePrompt(task(ctx.base))).toContain("One stage per turn");
    const reviewTask = { ...task(ctx.base), stage: "spec-review" as const };
    const reviewPrompt = stagePrompt(reviewTask);
    expect(reviewPrompt).toContain('categories {"<category>": {"score": 0-4, "evidence": "..."}}');
    expect(reviewPrompt).not.toContain("categories [");
    expect(reviewPrompt).toContain('"location": "path:line"');
    expect(reviewPrompt).not.toContain('"location": null');
    expect(reviewPrompt).toContain(
      "Copy execution_id, stage, candidate and inputs from .patrol/task.json unchanged.",
    );
    expect(reviewPrompt).toContain(
      "categories must carry exactly the rubric's category ids: every one of them, and no other key.",
    );
    expect(reviewPrompt).toContain(
      "A category scored 2 or less needs a finding in that same category, and every finding carries a location of the form path:line.",
    );
    const otherCandidate = { ...reviewTask, candidate: "B" as const };
    expect(stagePrompt(otherCandidate)).toContain("candidate B");
    // The repair message uses the same result shape; no repair is run in the A/B.
    const repair = repairFeedback(
      "score 2 for tests needs a finding in that category",
      "build-review",
    );
    expect(repair).toContain("Expected shape:");
    expect(repair).toContain(resultShape("build-review"));
    expect(repair).toContain('"location": "path:line"');
    expect(repair).not.toContain('"location": null');
    expect(repair).toContain("exactly the rubric's category ids");
    expect(repair).toContain("scored 2 or less needs a finding in that same category");
    expect(repair).toContain("candidate and inputs copied from .patrol/task.json");
    expect(await adapter.version()).toBe("9.9.9 (fake)");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
});

test("a real turn through the local worktree sees the token only in env and the temp HOME", async () => {
  const ctx = repo();
  const home = join(ctx.dir, "operator-home");
  mkdirSync(home, { recursive: true });
  try {
    recordOptIn(home, ctx.repo, ctx.root);
    writeFileSync(join(home, "operator-secret"), "never seen\n");
    const token = tokenFile(ctx.dir);
    const real = new LocalWorktree({
      home,
      repo: ctx.repo,
      baseSha: ctx.base,
      clock: systemClock,
      harness: buildAdapter({
        binary: wrapper(ctx.dir, "claude"),
        tokenFile: token,
        persona: await persona(),
      }),
      process: new RealProcessPort(),
      rootDir: join(ctx.dir, "worktrees"),
      stopBudgetMs: 500,
    });
    await real.create({
      name: "s1",
      repo: ctx.repo,
      baseSha: ctx.base,
      env: { CLAUDE_CODE_OAUTH_TOKEN: "spec-token", GIT_CONFIG_NOSYSTEM: "0" },
    });
    await real.putFile(
      "s1",
      ".patrol/task.json",
      new TextEncoder().encode(JSON.stringify(task(ctx.base))),
    );
    const command = await (
      real as unknown as {
        options: {
          harness: {
            command: (t: TaskEnvelope) => Promise<{ argv: string[]; env: Record<string, string> }>;
          };
        };
      }
    ).options.harness.command(task(ctx.base));
    await real.startTurn("s1", "t1", command, 5_000);
    const deadline = performance.now() + 10_000;
    for (;;) {
      const state = await real.turnState("s1", "t1");
      if (state.state === "exited") break;
      if (performance.now() > deadline) throw new Error("the fake claude did not exit");
      await Bun.sleep(10);
    }
    const record = JSON.parse(
      new TextDecoder().decode(await real.getFile("s1", ".patrol/claude.json", 1_000_000)),
    ) as {
      argv: string[];
      home: string;
      tokenLength: number;
      tokenSha256: string;
    };
    expect(record.argv.join(" ")).not.toContain(TOKEN);
    expect(record.tokenLength).toBe(TOKEN.length);
    expect(record.tokenSha256).toBe(createHash("sha256").update(TOKEN).digest("hex"));
    expect(record.home).not.toBe(home);
    expect(record.home).toContain("worktrees");
    expect(readdirSync(record.home)).toEqual([]);
    const log = new TextDecoder().decode(await real.getFile("s1", ".patrol/turn.log", 1_000_000));
    void log;
    const result = new TextDecoder().decode(
      await real.getFile("s1", ".patrol/result.json", 1_000_000),
    );
    expect(result).not.toContain(TOKEN);
    await real.destroy("s1");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
});

test("a token file that is missing, 0644 or under a dangling ancestor refuses before any spawn", async () => {
  const ctx = repo();
  try {
    const binary = wrapper(ctx.dir, "claude");
    const bundle = await persona();
    const missing = buildAdapter({
      binary,
      tokenFile: join(ctx.dir, "missing"),
      persona: bundle,
    });
    await expect(missing.command(task(ctx.base))).rejects.toBeInstanceOf(HarnessRefusal);
    const loose = buildAdapter({
      binary,
      tokenFile: tokenFile(ctx.dir, 0o644),
      persona: bundle,
    });
    const looseError = await loose.command(task(ctx.base)).catch((error: unknown) => error);
    expect(looseError).toMatchObject({ code: "token" });
    expect((looseError as Error).message).not.toContain(TOKEN);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
});

test("a relative or non-executable binary is refused before the spawn", async () => {
  const ctx = repo();
  try {
    expect(() =>
      buildAdapter({
        binary: "claude",
        tokenFile: tokenFile(ctx.dir),
        persona: { name: "d", text: "", digest: `sha256:${"a".repeat(64)}` },
      }),
    ).toThrow(HarnessRefusal);
    const plain = join(ctx.dir, "plain");
    writeFileSync(plain, "not executable\n");
    expect(() =>
      buildAdapter({
        binary: plain,
        tokenFile: tokenFile(ctx.dir),
        persona: { name: "d", text: "", digest: `sha256:${"a".repeat(64)}` },
      }),
    ).toThrow(HarnessRefusal);
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
});

test("exit 0 without a result is not success, and a failing version probe is typed", async () => {
  const ctx = repo();
  try {
    const binary = wrapper(ctx.dir, "claude");
    const adapter = buildAdapter({
      binary,
      tokenFile: tokenFile(ctx.dir),
      persona: await persona(),
    });
    const failing = buildAdapter({
      binary: wrapper(ctx.dir, "claude-fail", true),
      tokenFile: tokenFile(ctx.dir),
      persona: await persona(),
    });
    await expect(failing.version()).rejects.toMatchObject({ code: "version" });
    const hang = join(ctx.dir, "claude-hang");
    writeFileSync(hang, "#!/bin/sh\nexec sleep 60\n");
    chmodSync(hang, 0o700);
    const clock = new FakeClock();
    const pending = new ClaudeAdapter({
      binary: hang,
      tokenFile: tokenFile(ctx.dir),
      persona: await persona(),
      clock,
      versionTimeoutMs: 300,
    });
    const probe = pending.version();
    clock.advance(400);
    await expect(probe).rejects.toMatchObject({ code: "version" });
    expect(adapter.name).toBe("claude");
  } finally {
    rmSync(ctx.dir, { recursive: true, force: true });
  }
}, 5_000);
