import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildRunWiring, computePersonaDigest } from "@patrolworks/orchestrator";
import { systemClock } from "@patrolworks/platform";

const PERSONA = join(import.meta.dir, "../../content/personas/developer");

test("the composition root selects the real runtime only when the harness is configured (#59)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-wiring-"));
  try {
    const base = {
      home,
      repo: home,
      personaDir: PERSONA,
      clock: systemClock,
      workRootDir: join(home, "w"),
    };

    // Nothing configured: the off switch, and `doctor` says `disabled` rather than claiming a runtime.
    const off = await buildRunWiring({ ...base, env: {} });
    expect(off).toMatchObject({ kind: "ready", mode: "disabled" });

    // Half a configuration is a refusal, never a silent fallback.
    expect(
      await buildRunWiring({ ...base, env: { claudeBinary: process.execPath } }),
    ).toMatchObject({ kind: "refused" });

    // Both named: the claude harness and the local-worktree runtime, declaring `local-trusted`.
    const tokenFile = join(home, "token");
    writeFileSync(tokenFile, `${"a".repeat(64)}\n`, { mode: 0o600 });
    const ready = await buildRunWiring({
      ...base,
      env: { claudeBinary: process.execPath, claudeTokenFile: tokenFile },
    });
    expect(ready).toMatchObject({ kind: "ready", mode: "local-trusted" });
    if (ready.kind === "ready") expect(ready.harness.name).toBe("claude");
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the run loads the persona text through the agents map, never a hardcoded path (A1a)", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-wiring-persona-"));
  try {
    // A pinned bundle whose map names no agent for its own name: the text lookup must refuse,
    // not fall back to agents/developer.md (which exists in this copy).
    const dir = join(home, "bundle");
    mkdirSync(join(dir, "agents"), { recursive: true });
    copyFileSync(join(PERSONA, "agents", "developer.md"), join(dir, "agents", "developer.md"));
    const shape = { name: "developer", version: "0.0.0", agents: { other: "agents/developer.md" } };
    const draft = new Map([
      ["plugin.json", JSON.stringify({ ...shape, digest: `sha256:${"a".repeat(64)}` })],
      ["agents/developer.md", readFileSync(join(dir, "agents", "developer.md"), "utf8")],
    ]);
    writeFileSync(
      join(dir, "plugin.json"),
      JSON.stringify({ ...shape, digest: computePersonaDigest(draft) }),
    );
    const tokenFile = join(home, "token");
    writeFileSync(tokenFile, `${"a".repeat(64)}\n`, { mode: 0o600 });
    const refused = await buildRunWiring({
      home,
      repo: home,
      personaDir: dir,
      clock: systemClock,
      workRootDir: join(home, "w"),
      env: { claudeBinary: process.execPath, claudeTokenFile: tokenFile },
    });
    expect(refused).toMatchObject({
      kind: "refused",
      reason: "persona bundle has no agent for developer",
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
