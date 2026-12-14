import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildRunWiring } from "@patrolworks/orchestrator";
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
