import { expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EXPECTED_OUTPUTS, producerResultSchema, scoreResultSchema } from "@patrolworks/kernel";
import {
  computePersonaDigest,
  loadPersonaBundle,
  readPersonaBundle,
  verifyPersonaBundle,
} from "@patrolworks/orchestrator";

const DIR = resolve(import.meta.dir, "../../content/personas");
const BUNDLES = readdirSync(DIR).filter((name) => name !== ".DS_Store");

const filesOf = (name: string): string[] => [
  join(DIR, name, "plugin.json"),
  ...readdirSync(join(DIR, name, "agents")).map((item) => join(DIR, name, "agents", item)),
  ...(existsSync(join(DIR, name, "skills"))
    ? readdirSync(join(DIR, name, "skills"), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(DIR, name, "skills", entry.name, "SKILL.md"))
    : []),
];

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

const sanitize = (block: string): string =>
  block
    .replaceAll('"<64 hex>"', `"${"0".repeat(64)}"`)
    .replaceAll('"<40 hex>"', `"${"0".repeat(40)}"`);

const resultBlock = (text: string): unknown => {
  const match = /```json\n([\s\S]*?)\n```/.exec(text);
  if (match?.[1] === undefined) throw new Error("the persona has no JSON result example");
  return JSON.parse(sanitize(match[1]));
};

test("every result example parses against the kernel schema and names the real task inputs (R2)", () => {
  const kinds = new Set(["brief", "spec", "plan", "patch", "build-report"]);
  const agents = join(DIR, "patrol-workflow", "agents");
  const names = readdirSync(agents).filter((item) => item.endsWith(".md"));
  expect(names.sort()).toEqual([
    "analyst.md",
    "architect.md",
    "architecture-reviewer.md",
    "code-reviewer.md",
    "developer.md",
    "spec-reviewer.md",
  ]);
  for (const name of names) {
    const example = resultBlock(readFileSync(join(agents, name), "utf8"));
    const stage = (example as { stage: string }).stage;
    const parsed = stage.endsWith("-review")
      ? scoreResultSchema.safeParse(example)
      : producerResultSchema.safeParse(example);
    if (!parsed.success)
      throw new Error(
        `${name}: ${parsed.error.issues.map((issue: { message: string }) => issue.message).join("; ")}`,
      );
    const inputs = parsed.data.inputs;
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) expect(kinds.has(input.kind)).toBe(true);
  }
});

test("the persona content carries no residue of the mechanical rewrite (#88)", () => {
  for (const name of BUNDLES) {
    for (const file of filesOf(name)) {
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(/the repository root\//);
      expect(text).not.toMatch(/`the [^`]*`/);
    }
  }
  const implementation = readFileSync(
    join(DIR, "patrol-workflow", "skills", "implementation", "SKILL.md"),
    "utf8",
  );
  expect(implementation).toContain("git diff --cached --binary HEAD > changes.patch.txt");
  const developer = readFileSync(join(DIR, "patrol-workflow", "agents", "developer.md"), "utf8");
  expect(developer).toContain(
    "write nothing else outside the workspace, except scratch files in `/tmp`",
  );
});

const OUTPUT_FILES = new Set(
  Object.values(EXPECTED_OUTPUTS).flatMap((outputs) => Object.values(outputs)),
);
const INPUT_FILES: Record<string, string> = {
  brief: "brief.md",
  ...Object.assign({}, ...Object.values(EXPECTED_OUTPUTS)),
};

/** A named input is real when the loop writes that kind and filename; `instructions` is conditional. */
const knownInput = (kind: string, filename: string): boolean =>
  kind === "instructions" || INPUT_FILES[kind] === filename;

test("every file a bundle tells the agent to write is an EXPECTED_OUTPUTS file (#88 R1)", () => {
  const written = new Set<string>();
  for (const name of BUNDLES) {
    for (const file of filesOf(name)) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(/Write `([^`/\s]+)`/g)) {
        const file = match[1];
        if (file !== undefined) written.add(file);
      }
      for (const fence of text.matchAll(/```sh\n([\s\S]*?)```/g)) {
        for (const line of (fence[1] ?? "").split("\n")) {
          for (const match of line.matchAll(/>\s*([^\s/]+)/g)) {
            const file = match[1];
            if (file !== undefined) written.add(file);
          }
        }
      }
    }
  }
  expect([...written].sort()).toEqual([...OUTPUT_FILES].sort());
  for (const file of written) expect(OUTPUT_FILES.has(file)).toBe(true);
});

test("every input a bundle names is one the loop writes (#88 R2)", () => {
  const named = new Set<string>();
  for (const name of BUNDLES) {
    for (const file of filesOf(name)) {
      const text = readFileSync(file, "utf8");
      expect(text).not.toMatch(/\bissue\.md\b|telemetry\.json|candidate\.diff\.txt|checks\.json/);
      for (const match of text.matchAll(/\.patrol\/inputs\/[A-Za-z0-9._/-]+/g)) named.add(match[0]);
    }
  }
  expect(named.size).toBeGreaterThan(0);
  for (const path of named) {
    const file = /^\.patrol\/inputs\/([a-z-]+)\/([A-Za-z0-9._-]+)$/.exec(path);
    const dir = /^\.patrol\/inputs\/([a-z-]+)\/$/.exec(path);
    const ok =
      path === ".patrol/inputs/" ||
      (file !== null
        ? knownInput(file[1] ?? "", file[2] ?? "")
        : dir !== null
          ? knownInput(dir[1] ?? "", "")
          : false);
    expect({ path, ok }).toEqual({ path, ok: true });
  }
});
