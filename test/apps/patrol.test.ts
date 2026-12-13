import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "@patrolworks/patrol";
import { INVALID_ARGUMENTS, USAGE, WITHHELD } from "@patrolworks/platform";

const VALID = `version: 1
instance: example-host
owner: patrolworks
deploy:
  operators: []
  required_checks: []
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
    expect(await run(["doctor"], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain("yes config");
    rmSync(r.config);
    mkdirSync(r.config);
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("unknown config");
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
