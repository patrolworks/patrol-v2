#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  if (process.env.FAKE_CLAUDE_VERSION_FAIL === "1") process.exit(1);
  console.log("9.9.9 (fake)");
  process.exit(0);
}
const token = process.env.CLAUDE_CODE_OAUTH_TOKEN ?? "";
if (process.env.PATROL_TURN_LOG) writeFileSync(process.env.PATROL_TURN_LOG, "fake claude turn\n");
const task = JSON.parse(readFileSync(".patrol/task.json", "utf8")) as {
  execution_id: string;
  stage: string;
  candidate: string;
  inputs: unknown[];
};
const head = (() => {
  const done = Bun.spawnSync(["git", "rev-parse", "HEAD"], { stdout: "pipe", stderr: "pipe" });
  return done.exitCode === 0 ? done.stdout.toString().trim() : "0".repeat(40);
})();
writeFileSync(
  ".patrol/claude.json",
  `${JSON.stringify({
    argv: args,
    home: process.env.HOME ?? null,
    turnLog: process.env.PATROL_TURN_LOG ?? null,
    tokenLength: token.length,
    tokenSha256: createHash("sha256").update(token).digest("hex"),
    gitNoSystem: process.env.GIT_CONFIG_NOSYSTEM ?? null,
    gitGlobal: process.env.GIT_CONFIG_GLOBAL ?? null,
    gitPrompt: process.env.GIT_TERMINAL_PROMPT ?? null,
  })}\n`,
);
const mode = existsSync(".patrol/fake-mode")
  ? readFileSync(".patrol/fake-mode", "utf8").trim()
  : "";
if (mode === "no-result") process.exit(0);
if (mode === "bad-result") {
  writeFileSync(".patrol/result.json", "{not json");
  process.exit(0);
}
if (task.stage === "spec")
  writeFileSync("spec.md", "# Spec\n\n## Problem\nx\n\n## Requirements\nR1: y\n");
if (task.stage === "plan") writeFileSync("plan.md", "# Plan\n\n### Task: t\nA test.\n");
const outputs =
  task.stage === "spec"
    ? [{ kind: "spec", filename: "spec.md" }]
    : [{ kind: "plan", filename: "plan.md" }];
writeFileSync(
  ".patrol/result.json",
  `${JSON.stringify({
    schema_version: 1,
    execution_id: task.execution_id,
    stage: task.stage,
    summary: "the fake claude wrote its outputs",
    observed_head_sha: head,
    inputs: task.inputs,
    status: "succeeded",
    outputs,
    ...(task.stage === "plan" ? { scope: ["src"] } : {}),
  })}\n`,
);
