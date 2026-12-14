import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiServer, neutralizeControlChars, run } from "@patrolworks/patrol";
import { patrolConfigDir } from "@patrolworks/platform";
import { FakeBoardReader } from "@patrolworks/testing";

const SERVER_TOKEN = "a".repeat(64);

function rig() {
  const home = mkdtempSync(join(tmpdir(), "patrol-api-cli-"));
  const lines: { stream: "stdout" | "stderr"; text: string }[] = [];
  const deps = {
    home,
    cwd: home,
    version: "0.0.0",
    mode: "local-trusted" as "local-trusted" | "disabled",
    sink: {
      write(stream: "stdout" | "stderr", text: string) {
        lines.push({ stream, text });
      },
    },
    apiPort: undefined as string | undefined,
  };
  const out = (stream: "stdout" | "stderr"): string =>
    lines
      .filter((line) => line.stream === stream)
      .map((line) => line.text)
      .join("");
  return { home, deps, lines, out, cleanup: () => rmSync(home, { recursive: true, force: true }) };
}

function writeTokenFile(home: string, token: string): void {
  mkdirSync(patrolConfigDir(home), { recursive: true });
  writeFileSync(join(patrolConfigDir(home), "api-token"), `${token}\n`, { mode: 0o600 });
}

async function boardServer(token: string) {
  const fake = new FakeBoardReader([
    {
      id: "card-ansi",
      repo: "patrolworks/patrol",
      blockedReason: "retry \u001b[31mnow\u001b[0m\nnext",
      title: "bad \u001b[31mred\u001b[0m title",
      state: "blocked",
      stage: "build-review",
      round: 2,
      updatedAtMs: 3000,
    },
    {
      id: "card-1",
      repo: "patrolworks/patrol",
      title: "First card",
      state: "idle",
      stage: "spec",
      round: 0,
      updatedAtMs: 1000,
    },
  ]);
  const handle = await createApiServer({ token, board: fake });
  return { handle, fake };
}

test("board lists cards over the API with control characters neutralized, text readable", async () => {
  const r = rig();
  const { handle } = await boardServer(SERVER_TOKEN);
  try {
    writeTokenFile(r.home, SERVER_TOKEN);
    r.deps.apiPort = String(handle.port);

    expect(await run(["board"], r.deps)).toBe(0);
    const stdout = r.out("stdout");
    expect(stdout).not.toContain("\u001b");
    expect(stdout).toContain("\\x1b[31mred\\x1b[0m");
    expect(stdout).toContain("card-ansi blocked build-review r2");
    expect(stdout).toContain("reason: retry \\x1b[31mnow\\x1b[0m\\x0anext");
    expect(stdout).toContain("card-1 idle spec r0 First card\n");
    expect(stdout.indexOf("card-ansi")).toBeLessThan(stdout.indexOf("card-1"));

    linesReset(r);
    expect(await run(["show", "card-ansi"], r.deps)).toBe(0);
    const shown = r.out("stdout");
    expect(shown).not.toContain("\u001b");
    expect(shown).toContain("reason: retry \\x1b[31mnow\\x1b[0m\\x0anext");
    expect(shown).toContain("repo patrolworks/patrol");
    expect(shown).toContain("updated 3000");
  } finally {
    await handle.stop();
    r.cleanup();
  }
});

function linesReset(r: ReturnType<typeof rig>): void {
  r.lines.length = 0;
}

test("show of a missing card, missing port, and missing token file are typed exits without secrets", async () => {
  const r = rig();
  const { handle } = await boardServer(SERVER_TOKEN);
  try {
    // No apiPort configured.
    expect(await run(["board"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("error: api port not configured");
    linesReset(r);

    writeTokenFile(r.home, SERVER_TOKEN);
    r.deps.apiPort = String(handle.port);

    expect(await run(["show", "nope"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("error: not found: nope");
    linesReset(r);

    expect(await run(["show"], r.deps)).toBe(2);
    expect(await run(["board", "extra"], r.deps)).toBe(2);
  } finally {
    await handle.stop();
    r.cleanup();
  }

  const bare = rig();
  try {
    bare.deps.apiPort = String(handle.port);
    expect(await run(["board"], bare.deps)).toBe(1);
    expect(bare.out("stdout")).toContain("error: api token missing");
    expect(bare.out("stdout")).not.toContain(SERVER_TOKEN);
  } finally {
    bare.cleanup();
  }
});

test("a token mismatch is unauthorized and neither token reaches the output", async () => {
  const r = rig();
  const { handle } = await boardServer("c".repeat(64));
  try {
    writeTokenFile(r.home, SERVER_TOKEN);
    r.deps.apiPort = String(handle.port);
    expect(await run(["board"], r.deps)).toBe(1);
    const stdout = r.out("stdout");
    expect(stdout).toContain("error: api unauthorized");
    expect(stdout).not.toContain("c".repeat(64));
    expect(stdout).not.toContain(SERVER_TOKEN);
  } finally {
    await handle.stop();
    r.cleanup();
  }
});

test("neutralizeControlChars escapes C0, C1 and DEL, leaving readable text intact", () => {
  expect(neutralizeControlChars("a\tb\nc\u007fd\u0085e")).toBe("a\\x09b\\x0ac\\x7fd\\x85e");
  expect(neutralizeControlChars("plain title")).toBe("plain title");
  expect(neutralizeControlChars("\u001b[31m")).toBe("\\x1b[31m");
});
