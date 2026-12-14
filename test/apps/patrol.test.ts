import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DisabledRuntime } from "@patrolworks/orchestrator";
import { run, run as runCli } from "@patrolworks/patrol";
import { INVALID_ARGUMENTS, USAGE, WITHHELD } from "@patrolworks/platform";
import { StaticHarness } from "@patrolworks/testing";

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
    mode: "local-trusted" as "local-trusted" | "disabled",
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

/** A real git checkout, so the doctor can match an opt-in by path and root commit. */
function checkout(): { dir: string; root: string } {
  const dir = mkdtempSync(join(tmpdir(), "patrol-doctor-repo-"));
  const git = (args: readonly string[]): string => {
    const done = Bun.spawnSync(["git", "-C", dir, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH ?? "", HOME: dir },
    });
    if (done.exitCode !== 0) throw new Error(done.stderr.toString());
    return done.stdout.toString().trim();
  };
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.test"]);
  git(["config", "user.name", "test"]);
  writeFileSync(join(dir, "a.txt"), "a\n");
  git(["add", "a.txt"]);
  git(["commit", "-m", "base"]);
  mkdirSync(join(dir, "nested"), { recursive: true });
  // The record stores the canonical path, which is what the runtime compares against.
  return { dir: realpathSync(dir), root: git(["rev-list", "--max-parents=0", "HEAD"]) };
}

test("doctor reports the runtime mode the root composes, and `disabled` is `no`", async () => {
  const r = rig();
  try {
    r.write(VALID);
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("yes runtime: local-trusted");

    // The off switch is the root's choice, and the doctor says so instead of printing a mode it chose itself.
    r.deps.mode = "disabled";
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("no runtime: disabled: no runtime is wired");
  } finally {
    r.cleanup();
  }
});

test("doctor trusts the checkout it runs in, by path and root commit, and no other record", async () => {
  const r = rig();
  const mine = checkout();
  const other = checkout();
  const trust = join(r.home, ".config/patrol/trust.json");
  const record = (path: string, root: string): void => {
    mkdirSync(join(r.home, ".config/patrol"), { recursive: true });
    writeFileSync(
      trust,
      `${JSON.stringify({ version: 1, records: [{ path, root }] }, null, 2)}\n`,
      { mode: 0o600 },
    );
  };
  try {
    r.write(VALID);
    r.deps.cwd = mine.dir;

    // No opt-in at all.
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("yes config");
    expect(r.out("stdout")).toContain("no trust: no repository opted in");

    // A record for another repository never gives `yes` for this one.
    record(other.dir, other.root);
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("no trust: this checkout is not opted in");

    // The same path at another root is not this checkout either.
    record(mine.dir, "a".repeat(40));
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("no trust: this checkout is not opted in");

    // This checkout, at its own root: opted in, and the report names no path.
    record(mine.dir, mine.root);
    expect(await run(["doctor"], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain("yes trust: this checkout is opted in");
    expect(r.out("stdout")).not.toContain(mine.dir);

    // A subdirectory is the same checkout, not a different one.
    r.deps.cwd = join(mine.dir, "nested");
    expect(await run(["doctor"], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain("yes trust: this checkout is opted in");
    r.deps.cwd = mine.dir;

    // A malformed file is unknown, never an empty list, and so is a directory that is not a checkout.
    writeFileSync(trust, "{not json", { mode: 0o600 });
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("unknown trust: trust.json is not JSON");
    record(mine.dir, mine.root);
    r.deps.cwd = r.home;
    expect(await run(["doctor"], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain(
      "unknown trust: the working directory is not a git repository",
    );
  } finally {
    rmSync(mine.dir, { recursive: true, force: true });
    rmSync(other.dir, { recursive: true, force: true });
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

test("trust records the checkout, and revoke takes it back with declared semantics (#59 point 9)", async () => {
  const r = rig();
  const repo = checkout();
  const trust = join(r.home, ".config/patrol/trust.json");
  try {
    r.write(VALID);
    // A path that is not a git checkout is refused with zero effect.
    expect(await run(["trust", r.home], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("error: not a git repository");
    expect(existsSync(trust)).toBe(false);

    // Grant: the top level and the root are shown, and the record is written 0600 for that path and root.
    expect(await run(["trust", repo.dir], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain(`trusted ${repo.dir}`);
    expect(r.out("stdout")).toContain(`root ${repo.root}`);
    expect(statSync(trust).mode & 0o777).toBe(0o600);
    const written = JSON.parse(readFileSync(trust, "utf8")) as {
      version: number;
      records: { path: string; root: string }[];
    };
    expect(written).toEqual({ version: 1, records: [{ path: repo.dir, root: repo.root }] });

    // Grant is idempotent: the same checkout twice is one record.
    expect(await run(["trust", join(repo.dir, "nested")], r.deps)).toBe(0);
    expect((JSON.parse(readFileSync(trust, "utf8")) as { records: unknown[] }).records.length).toBe(
      1,
    );

    // Revoke: the record goes, the file stays as an empty list, and a second revoke is a refusal with zero effect.
    expect(await run(["trust", "--revoke", repo.dir], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain("revoked ");
    expect(r.out("stdout")).toContain("remaining 0");
    expect(JSON.parse(readFileSync(trust, "utf8"))).toEqual({ version: 1, records: [] });
    expect(await run(["trust", "--revoke", repo.dir], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("error: no opt-in record for this checkout");

    // An invalid trust file is refused by both commands, and left byte for byte as it was: grant never throws.
    writeFileSync(trust, "{not json", { mode: 0o600 });
    expect(await run(["trust", "--revoke", repo.dir], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("error: trust record invalid: trust.json is not JSON");
    expect(readFileSync(trust, "utf8")).toBe("{not json");
    expect(await run(["trust", repo.dir], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("error: trust record invalid: trust.json is not JSON");
    expect(readFileSync(trust, "utf8")).toBe("{not json");

    // A trust file that is well formed but not `0600` is refused the same way, and grant does not rewrite it.
    writeFileSync(trust, `${JSON.stringify({ version: 1, records: [] })}\n`, { mode: 0o644 });
    chmodSync(trust, 0o644);
    expect(await run(["trust", repo.dir], r.deps)).toBe(1);
    expect(r.out("stdout")).toContain("error: trust record invalid: trust.json must be 0600");
    expect(statSync(trust).mode & 0o777).toBe(0o644);

    // With the file removed, grant works again.
    rmSync(trust);
    expect(await run(["trust", repo.dir], r.deps)).toBe(0);
    expect(r.out("stdout")).toContain(`trusted ${repo.dir}`);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
    r.cleanup();
  }
});

test("patrol run resolves the base and reports a wiring refusal, never 'invalid arguments' (#59 R2/R3)", async () => {
  const r = rig();
  const repo = checkout();
  const brief = join(r.home, "brief.md");
  writeFileSync(brief, "# Brief\n\nthe brief\n");
  try {
    const run = {
      harness: new StaticHarness("stub", ["true"], {}, "0.0.0-test"),
      runtime: new DisabledRuntime(),
      personaDir: join(import.meta.dir, "../../content/personas/developer"),
      storePath: join(r.home, "state.db"),
      forgeDir: join(r.home, "forge.git"),
      rubric: { categories: ["correctness"], sha256: "0".repeat(64) },
    };
    r.deps.cwd = repo.dir;
    const withRun = { ...r.deps, run };
    try {
      // A base that is not a commit of this checkout is refused before the store exists.
      expect(await runCli(["run", "c1", "--brief", brief, "--base", "nope"], withRun)).toBe(1);
      expect(r.out("stdout")).toContain("error: the base is not a commit of this checkout");
      expect(existsSync(join(r.home, "state.db"))).toBe(false);

      // The composition root's refusal is reported with its reason and exit 1, not as invalid arguments.
      const refused = {
        ...withRun,
        wiringRefusal: "the claude harness needs both its binary and its token file",
      };
      expect(await runCli(["run", "c1", "--brief", brief], refused)).toBe(1);
      expect(r.out("stdout")).toContain(
        "error: the claude harness needs both its binary and its token file",
      );
      expect(r.out("stderr")).not.toContain(INVALID_ARGUMENTS);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  } finally {
    r.cleanup();
  }
});
