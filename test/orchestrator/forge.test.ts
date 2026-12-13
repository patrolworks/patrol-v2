import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalForge, publishToLocalForge, readLocalForgeRef } from "@patrolworks/orchestrator";

function git(args: readonly string[], cwd: string): string {
  return execFileSync("git", [...args], { cwd, encoding: "utf8" }).trim();
}

function rig() {
  const home = mkdtempSync(join(tmpdir(), "patrol-forge-"));
  const work = join(home, "work");
  const forge = join(home, "forge.git");
  execFileSync("git", ["init", "-q", "-b", "main", work], { encoding: "utf8" });
  git(["config", "user.email", "test@example.invalid"], work);
  git(["config", "user.name", "Patrol Test"], work);
  const commit = (text: string): string => {
    writeFileSync(join(work, "file.txt"), text);
    git(["add", "file.txt"], work);
    git(["commit", "-q", "-m", text.trim()], work);
    return git(["rev-parse", "HEAD"], work);
  };
  return {
    home,
    work,
    forge,
    commit,
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

test("init, create-only publish, no-op republish, and lease-checked update", async () => {
  const r = rig();
  try {
    expect(await initLocalForge(r.forge)).toEqual({ kind: "ok", path: r.forge });
    expect(await readLocalForgeRef(r.forge, "topic")).toEqual({ kind: "absent" });

    const sha1 = r.commit("one\n");
    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha1,
        branch: "topic",
        expectedSha: null,
      }),
    ).toEqual({ kind: "published", sha: sha1 });
    expect(await readLocalForgeRef(r.forge, "topic")).toEqual({ kind: "present", sha: sha1 });

    // Same SHA again: a no-op success, decided before any push.
    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha1,
        branch: "topic",
        expectedSha: sha1,
      }),
    ).toEqual({ kind: "published", sha: sha1 });

    const sha2 = r.commit("two\n");
    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha2,
        branch: "topic",
        expectedSha: sha1,
      }),
    ).toEqual({ kind: "published", sha: sha2 });
    expect(await readLocalForgeRef(r.forge, "topic")).toEqual({ kind: "present", sha: sha2 });
  } finally {
    r.cleanup();
  }
});

test("a stale expectation and create-only on an existing ref are typed conflicts that change nothing", async () => {
  const r = rig();
  try {
    await initLocalForge(r.forge);
    const sha1 = r.commit("one\n");
    const sha2 = r.commit("two\n");
    await publishToLocalForge({
      forgeDir: r.forge,
      workDir: r.work,
      sha: sha1,
      branch: "topic",
      expectedSha: null,
    });

    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha2,
        branch: "topic",
        expectedSha: sha2,
      }),
    ).toEqual({ kind: "conflict", currentSha: sha1 });
    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha2,
        branch: "topic",
        expectedSha: null,
      }),
    ).toEqual({ kind: "conflict", currentSha: sha1 });
    expect(await readLocalForgeRef(r.forge, "topic")).toEqual({ kind: "present", sha: sha1 });

    // Expecting a SHA on a ref that does not exist is also a conflict, naming the absence.
    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha1,
        branch: "other",
        expectedSha: sha1,
      }),
    ).toEqual({ kind: "conflict", currentSha: null });
  } finally {
    r.cleanup();
  }
});

test("invalid branches and SHAs are refused before any git mutation; slashed branches work", async () => {
  const r = rig();
  try {
    await initLocalForge(r.forge);
    const sha1 = r.commit("one\n");
    for (const branch of ["", "../evil", "a..b", "a b", "a~b", "a.lock", ".hidden", "a/"]) {
      const result = await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha1,
        branch,
        expectedSha: null,
      });
      expect(`${branch} -> ${result.kind}`).toBe(`${branch} -> refused`);
    }
    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: "xyz",
        branch: "topic",
        expectedSha: null,
      }),
    ).toEqual({ kind: "refused", reason: "invalid-sha" });
    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha1,
        branch: "topic",
        expectedSha: "ABC",
      }),
    ).toEqual({ kind: "refused", reason: "invalid-sha" });

    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha: sha1,
        branch: "feature/topic",
        expectedSha: null,
      }),
    ).toEqual({ kind: "published", sha: sha1 });
  } finally {
    r.cleanup();
  }
});

test("a missing work directory is a typed failure, and the forge ref stays absent", async () => {
  const r = rig();
  try {
    await initLocalForge(r.forge);
    const sha1 = r.commit("one\n");
    const result = await publishToLocalForge({
      forgeDir: r.forge,
      workDir: join(r.home, "no-such-work"),
      sha: sha1,
      branch: "topic",
      expectedSha: null,
    });
    expect(result.kind).toBe("failure");
    expect(await readLocalForgeRef(r.forge, "topic")).toEqual({ kind: "absent" });
    expect(await readLocalForgeRef(join(r.home, "no-such-forge"), "topic")).toEqual({
      kind: "failure",
    });
    expect(await initLocalForge("")).toEqual({ kind: "failure" });
  } finally {
    r.cleanup();
  }
});

test("forge git runs under the explicit env only: a poisoned operator environment cannot steer it (audit #49)", async () => {
  const r = rig();
  const decoy = join(r.home, "decoy.git");
  const poisonHome = join(r.home, "poison-home");
  const poisonKeys = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
    "HOME",
  ] as const;
  const saved = new Map(poisonKeys.map((key) => [key, process.env[key]]));
  try {
    expect(await initLocalForge(decoy)).toEqual({ kind: "ok", path: decoy });
    expect(await initLocalForge(r.forge)).toEqual({ kind: "ok", path: r.forge });
    const sha = r.commit("poison\n");

    // Poison the operator environment: redirection, config steering, and a hostile HOME .gitconfig.
    process.env.GIT_DIR = decoy;
    process.env.GIT_WORK_TREE = r.work;
    process.env.GIT_CONFIG_PARAMETERS = "'core.bare=false'";
    process.env.GIT_CONFIG_COUNT = "1";
    process.env.GIT_CONFIG_KEY_0 = "core.bare";
    process.env.GIT_CONFIG_VALUE_0 = "false";
    process.env.HOME = poisonHome;
    const { mkdirSync } = await import("node:fs");
    mkdirSync(poisonHome, { recursive: true });
    writeFileSync(join(poisonHome, ".gitconfig"), "[core]\n\tbare = false\n");

    expect(
      await publishToLocalForge({
        forgeDir: r.forge,
        workDir: r.work,
        sha,
        branch: "topic",
        expectedSha: null,
      }),
    ).toEqual({ kind: "published", sha });
    expect(await readLocalForgeRef(r.forge, "topic")).toEqual({ kind: "present", sha });
    // The decoy the poison pointed at stayed empty: nothing leaked through the inherited environment.
    expect(await readLocalForgeRef(decoy, "topic")).toEqual({ kind: "absent" });
    expect(existsSync(join(r.forge, "refs/heads/topic"))).toBe(true);
  } finally {
    for (const key of [...poisonKeys, "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0"] as const) {
      const value = saved.get(key as (typeof poisonKeys)[number]);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    delete process.env.GIT_CONFIG_KEY_0;
    delete process.env.GIT_CONFIG_VALUE_0;
    r.cleanup();
  }
});
