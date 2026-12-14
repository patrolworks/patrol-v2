import { expect, test } from "bun:test";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  computePersonaDigest,
  loadPersonaBundle,
  readPersonaBundle,
  verifyPersonaBundle,
} from "@patrolworks/orchestrator";

const DIR = resolve(import.meta.dir, "../../content/personas");
const BUNDLES = readdirSync(DIR).filter((name) => name !== ".DS_Store");

test("every initial persona bundle verifies against its declared canonical digest", async () => {
  expect(BUNDLES.sort()).toEqual(["developer", "patrol-workflow", "reviewer"]);
  for (const name of BUNDLES) {
    const dir = join(DIR, name);
    const verified = await verifyPersonaBundle(dir);
    if (verified.kind !== "ok") throw new Error(`${name}: ${verified.kind}`);
    const read = await readPersonaBundle(dir);
    if (read.kind !== "ok") throw new Error(`${name}: read ${read.kind}`);
    expect(verified.digest).toBe(computePersonaDigest(read.files));
    const loaded = await loadPersonaBundle(dir);
    if (loaded.kind !== "ok") throw new Error(`${name}: load ${loaded.kind}`);
    expect(loaded.agents.size).toBeGreaterThan(0);
  }
});

test("the initial personas carry the .patrol stage contract, never a /sandbox path", () => {
  for (const name of BUNDLES) {
    for (const file of [
      "plugin.json",
      ...readdirSync(join(DIR, name, "agents")).map((item) => `agents/${item}`),
    ]) {
      const text = readFileSync(join(DIR, name, file), "utf8");
      expect(text).not.toContain("/sandbox");
    }
  }
  const reviewer = readFileSync(join(DIR, "reviewer", "agents/reviewer.md"), "utf8");
  expect(reviewer).toContain(".patrol/result.json");
  expect(reviewer).toContain("rubric_sha256");
});

test("flipping one byte of a bundle is a digest mismatch, never a silent pass (A1b)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-persona-tamper-"));
  try {
    cpSync(join(DIR, "reviewer"), join(dir, "reviewer"), { recursive: true });
    const file = join(dir, "reviewer", "agents", "reviewer.md");
    writeFileSync(file, `${readFileSync(file, "utf8")}flip\n`);
    const verified = await verifyPersonaBundle(join(dir, "reviewer"));
    expect(verified.kind).toBe("digest-mismatch");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
