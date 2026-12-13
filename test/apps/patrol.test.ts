import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "@patrolworks/patrol";
import { INVALID_ARGUMENTS, USAGE, WITHHELD } from "@patrolworks/platform";

const VALID = `version: 1
instance: example-host
owner: patrolworks
repositories: {}
`;

function rig() {
  const home = mkdtempSync(join(tmpdir(), "patrol-cli-"));
  const lines: { stream: "stdout" | "stderr"; text: string }[] = [];
  const deps = {
    home,
    cwd: home,
    version: "0.0.0",
    sink: {
      write(stream: "stdout" | "stderr", text: string) {
        lines.push({ stream, text });
      },
    },
  };
  const config = join(home, ".config/patrol/patrol.yaml");
  const write = (text: string): void => {
    mkdirSync(join(home, ".config/patrol"), { recursive: true });
    writeFileSync(config, text);
  };
  const out = (stream: "stdout" | "stderr"): string =>
    lines
      .filter((line) => line.stream === stream)
      .map((line) => line.text)
      .join("");
  return {
    home,
    deps,
    lines,
    config,
    write,
    out,
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

test("help, version and invalid arguments are typed exits", async () => {
  const r = rig();
  try {
    expect(await run([], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain(USAGE);
    expect(await run(["--version"], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain("patrol 0.0.0");
    expect(await run(["nope"], r.deps)).toBe(2);
    expect(r.out("stderr")).toContain(INVALID_ARGUMENTS);
  } finally {
    r.cleanup();
  }
});

test("config check reads the file and names every invalid path", async () => {
  const r = rig();
  try {
    r.write(VALID);
    expect(await run(["config", "check"], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain("ok");
    r.write(`${VALID}\nengine: apple\n`);
    expect(await run(["config", "check"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("engine: unknown key");
    r.write(VALID);
    expect(await run(["config", "check", "--file", r.config], r.deps)).toBe(0);
  } finally {
    r.cleanup();
  }
});

test("doctor is tri-state: a missing config is `no` and an unreadable one is `unknown`", async () => {
  const r = rig();
  try {
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("no config");
    r.write(VALID);
    rmSync(r.config);
    mkdirSync(r.config);
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("unknown config");
  } finally {
    r.cleanup();
  }
});

test("doctor reports the runtime mode and the trust the operator recorded", async () => {
  const r = rig();
  try {
    r.write(VALID);
    // No opt-in yet: the runtime is the F1 one, and no repository is trusted.
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("yes runtime: local-trusted");
    expect(r.out("stdout")).toContain("no trust: no repository opted in");

    // A malformed record is unknown, never an empty list.
    const trust = join(r.home, ".config/patrol/trust.json");
    mkdirSync(join(r.home, ".config/patrol"), { recursive: true });
    writeFileSync(trust, "{not json", { mode: 0o600 });
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("unknown trust: trust.json is not JSON");

    // One recorded opt-in: the mode and the count, and no path in the output.
    const repo = mkdtempSync(join(tmpdir(), "patrol-doctor-repo-"));
    writeFileSync(
      trust,
      `${JSON.stringify({ version: 1, records: [{ path: repo, root: "a".repeat(40) }] }, null, 2)}\n`,
      { mode: 0o600 },
    );
    try {
      expect(await run(["doctor"], r.deps)).toBe(0);
      expect(r.out("stdout")).toContain("yes trust: 1 repository opted in");
      expect(r.out("stdout")).not.toContain(repo);
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  } finally {
    r.cleanup();
  }
});

test("an unreadable secret source closes the output", async () => {
  const r = rig();
  try {
    mkdirSync(join(r.home, ".config/patrol"), { recursive: true });
    symlinkSync(join(r.home, "missing"), join(r.home, ".config/patrol/secrets.env"));
    expect(await run(["--version"], r.deps)).toBe(1);
    expect(r.out("stderr")).toContain(WITHHELD);
  } finally {
    r.cleanup();
  }
});
