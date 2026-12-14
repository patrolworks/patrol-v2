import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  abReport,
  captureAnswer,
  instrumentOf,
  reviewTask,
  STAGED_INPUTS,
  spawnTurn,
  usageOf,
  withModel,
} from "../../scripts/ab-report.ts";
import { CASES } from "../support/ab/cases.ts";
import type { Arm } from "../support/ab/runner.ts";

test("the A/B report refuses before any call when the harness is not configured (#A5)", async () => {
  const out = join(mkdtempSync(join(tmpdir(), "patrol-ab-refusal-")), "report.json");
  const missing = await abReport({ binary: undefined, tokenFile: undefined, out });
  expect("refusal" in missing && missing.refusal).toContain("PATROL_CLAUDE_BIN");
  const badToken = await abReport({ binary: process.execPath, tokenFile: join(out, "none"), out });
  expect("refusal" in badToken && badToken.refusal).toContain("token file");
  expect(() => statSync(out)).toThrow();
});

test("the usage parser reads the CLI's JSON envelope and ignores the rest of the log (#A5)", () => {
  expect(usageOf("")).toBe(0);
  expect(usageOf("the answer text\n{not json}\n")).toBe(0);
  expect(
    usageOf(
      '{"type":"result","usage":{"input_tokens":120,"output_tokens":30}}\nmore text\n{"usage":{"input_tokens":5}}\n',
    ),
  ).toBe(155);
});

test("a token file that is not 0600 is refused before the rubric or any call (#A5)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-ab-token-"));
  try {
    const token = join(dir, "token");
    writeFileSync(token, `${"a".repeat(64)}\n`, { mode: 0o644 });
    const out = join(dir, "report.json");
    const result = await abReport({ binary: process.execPath, tokenFile: token, out });
    expect("refusal" in result && result.refusal).toContain("the claude token file is");
    expect(() => statSync(out)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the review task never carries the arm's identity into the sandbox (#A5 R1)", () => {
  const item = CASES.find((candidate) => candidate.id === "ab-home-repo");
  if (item === undefined) throw new Error("no case");
  const arm: Arm = {
    label: "A",
    name: "reviewer",
    digest: "a".repeat(64),
    text: "the baseline persona",
  };
  const task = reviewTask(
    { caseId: item.id, label: arm.label, run: 1 },
    arm,
    "b".repeat(40),
    STAGED_INPUTS({ brief: "the brief", spec: "s", plan: "p", patch: "d", "build-report": "r" }),
  );
  const text = JSON.stringify(task);
  // "candidate" is the kernel envelope's own slot; the arm's name is what must never reach the sandbox.
  expect(text).not.toContain("baseline");
  expect(text).not.toContain("reviewer-");
  expect(task.profile.name).toBe("reviewer");
  expect(task.inputs.map((input) => input.kind)).toEqual([
    "brief",
    "spec",
    "plan",
    "patch",
    "build-report",
  ]);
});

test("the turn spawn captures the CLI's usage line and its own private HOME, end to end (#A5 R2)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-ab-spawn-"));
  try {
    const cwd = join(dir, "workspace");
    const home = join(dir, "home");
    mkdirSync(join(cwd, ".patrol"), { recursive: true });
    const stub = join(dir, "stub");
    writeFileSync(
      stub,
      `#!/bin/sh\nprintf '%s\\n' '{"usage":{"input_tokens":120,"output_tokens":30}}'\nprintf 'HOME=%s\\n' "$HOME"\nprintf '%s\\n' '{"status":"scored"}' > .patrol/result.json\n`,
      { mode: 0o755 },
    );
    const turn = await spawnTurn({
      command: { argv: [stub], env: {} },
      cwd,
      home,
      deadlineMs: 5_000,
    });
    expect(turn.exitCode).toBe(0);
    expect(usageOf(turn.stdout)).toBe(150);
    expect(turn.stdout).toContain(`HOME=${home}`);
    expect(readFileSync(join(cwd, ".patrol", "result.json"), "utf8")).toContain("scored");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("both arms get the one measured model in their command, and the report records it (#A5)", () => {
  const base = { argv: ["/bin/claude", "-p", "the prompt"], env: { A: "1" } };
  const haiku = withModel(base, "haiku");
  expect(haiku.argv).toEqual(["/bin/claude", "-p", "the prompt", "--model", "haiku"]);
  expect(haiku.env).toEqual({ A: "1" });
  expect(withModel(base, " ")).toEqual(base);
});

test("an unreadable result file is captured as missing, never thrown (#A5 diag)", async () => {
  const missing = await captureAnswer(async () => {
    throw new Error("ENOENT");
  });
  expect(missing).toEqual({ answer: "", missing: true });
  const present = await captureAnswer(async () => new TextEncoder().encode("{}\n"));
  expect(present).toEqual({ answer: "{}\n", missing: false });
});

test("the instrument metadata names the repository commit, the version and the run's UTC time (#A5)", () => {
  const fixed = instrumentOf(undefined, () => new Date("2026-12-15T12:00:00.000Z"));
  expect(fixed.head).toMatch(/^[0-9a-f]{40}$/);
  expect(fixed.version).toMatch(/^\d+\.\d+\.\d+/);
  expect(fixed.at).toBe("2026-12-15T12:00:00.000Z");
  const bare = mkdtempSync(join(tmpdir(), "patrol-ab-instrument-"));
  try {
    expect(instrumentOf(bare)).toMatchObject({ head: null, version: "" });
  } finally {
    rmSync(bare, { recursive: true, force: true });
  }
});
