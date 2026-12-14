import { expect, test } from "bun:test";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  computePersonaDigest,
  loadPersonaBundle,
  MAX_BUNDLE_FILE_BYTES,
  parsePersonaManifest,
  readPersonaBundle,
  verifyPersonaBundle,
} from "@patrolworks/orchestrator";

const BUNDLE = resolve(import.meta.dir, "../../content/personas/developer");
const DIGEST = `sha256:${"a".repeat(64)}`;
const AGENTS = { developer: "agents/developer.md" };

test("the digest is canonical: order, line endings and the digest field itself never change it", () => {
  const manifest = (digest: string): string =>
    JSON.stringify({ name: "developer", version: "0.1.0", digest, agents: AGENTS });
  const base = new Map([
    ["plugin.json", manifest(DIGEST)],
    ["agents/developer.md", "# developer\nline two\n"],
  ]);
  const reordered = new Map([
    ["agents/developer.md", "# developer\r\nline two\r\n"],
    ["plugin.json", manifest(`sha256:${"b".repeat(64)}`)],
  ]);
  expect(computePersonaDigest(reordered)).toBe(computePersonaDigest(base));

  const changedContent = new Map(base);
  changedContent.set("agents/developer.md", "# developer\nline two changed\n");
  expect(computePersonaDigest(changedContent)).not.toBe(computePersonaDigest(base));

  const renamed = new Map(base);
  renamed.delete("agents/developer.md");
  renamed.set("agents/coder.md", "# developer\nline two\n");
  expect(computePersonaDigest(renamed)).not.toBe(computePersonaDigest(base));

  const remapped = new Map(base);
  remapped.set(
    "plugin.json",
    JSON.stringify({
      name: "developer",
      version: "0.1.0",
      digest: DIGEST,
      agents: { developer: "agents/coder.md" },
    }),
  );
  expect(computePersonaDigest(remapped)).not.toBe(computePersonaDigest(base));

  expect(computePersonaDigest(new Map())).toBe(
    `sha256:${"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"}`,
  );
});

test("the shipped developer bundle verifies against its declared digest", async () => {
  const read = await readPersonaBundle(BUNDLE);
  expect(read.kind).toBe("ok");
  if (read.kind !== "ok") return;
  const manifest = parsePersonaManifest(read.files.get("plugin.json") ?? "");
  expect(manifest.kind).toBe("ok");

  const verified = await verifyPersonaBundle(BUNDLE);
  expect(verified.kind).toBe("ok");
  if (verified.kind !== "ok" || manifest.kind !== "ok") return;
  expect(verified.name).toBe("developer");
  expect(verified.digest).toBe(manifest.manifest.digest);
});

test("any content tamper after stamping is a digest mismatch, never a silent pass", async () => {
  const home = mkdtempSync(join(tmpdir(), "patrol-persona-"));
  const copy = join(home, "developer");
  try {
    mkdirSync(join(copy, "agents"), { recursive: true });
    copyFileSync(join(BUNDLE, "plugin.json"), join(copy, "plugin.json"));
    copyFileSync(join(BUNDLE, "agents/developer.md"), join(copy, "agents/developer.md"));
    expect((await verifyPersonaBundle(copy)).kind).toBe("ok");

    writeFileSync(join(copy, "agents/developer.md"), "# developer\ntampered\n");
    const tampered = await verifyPersonaBundle(copy);
    expect(tampered.kind).toBe("digest-mismatch");

    // Rewriting the declared digest to another well-formed value cannot make tampered content verify:
    // the declared value is excluded from the computation, so the mismatch names both sides.
    const manifest = JSON.parse(readFileSync(join(copy, "plugin.json"), "utf8")) as {
      name: string;
      version: string;
      digest: string;
    };
    if (tampered.kind === "digest-mismatch") {
      expect(tampered.declared).toBe(manifest.digest);
      writeFileSync(
        join(copy, "plugin.json"),
        JSON.stringify(
          {
            name: manifest.name,
            version: manifest.version,
            digest: tampered.computed,
            agents: (manifest as { agents?: unknown }).agents,
          },
          null,
          2,
        ),
      );
      expect((await verifyPersonaBundle(copy)).kind).toBe("ok");
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("manifest grammar: the closed richer shape is enforced (A1a)", () => {
  const ok = { name: "developer", version: "0.1.0", digest: DIGEST, agents: AGENTS };
  expect(parsePersonaManifest(JSON.stringify(ok))).toEqual({
    kind: "ok",
    manifest: { ...ok, skills: {} },
  });
  const withSkills = { ...ok, skills: { review: "skills/review.md" } };
  expect(parsePersonaManifest(JSON.stringify(withSkills))).toEqual({
    kind: "ok",
    manifest: withSkills,
  });
  const invalid = [
    "not json",
    "[]",
    "null",
    JSON.stringify({ version: "0.1.0", digest: DIGEST, agents: AGENTS }),
    JSON.stringify({ ...ok, name: "Developer" }),
    JSON.stringify({ ...ok, name: "1developer" }),
    JSON.stringify({ ...ok, version: "0.1" }),
    JSON.stringify({ ...ok, version: "v0.1.0" }),
    JSON.stringify({ ...ok, digest: "sha256:xyz" }),
    JSON.stringify({ ...ok, digest: "a".repeat(64) }),
    // The shape is closed: anything beyond name/version/digest/agents/skills is refused.
    JSON.stringify({ ...ok, extra: true }),
    JSON.stringify({ ...ok, agents: undefined }),
    JSON.stringify({ ...ok, agents: {} }),
    JSON.stringify({ ...ok, agents: [] }),
    JSON.stringify({ ...ok, agents: { Developer: "agents/developer.md" } }),
    JSON.stringify({ ...ok, agents: { developer: "/agents/developer.md" } }),
    JSON.stringify({ ...ok, agents: { developer: "../developer.md" } }),
    JSON.stringify({ ...ok, agents: { developer: "agents\\developer.md" } }),
    JSON.stringify({ ...ok, agents: { developer: "" } }),
    JSON.stringify({ ...ok, skills: [] }),
    JSON.stringify({ ...ok, skills: { review: "/skills/review.md" } }),
  ];
  for (const text of invalid) {
    expect(parsePersonaManifest(text).kind).toBe("invalid");
  }
});

test("a missing bundle directory is a typed failure, never an empty ok", async () => {
  expect((await readPersonaBundle(join(tmpdir(), "patrol-persona-absent-xyz"))).kind).toBe(
    "failure",
  );
  expect((await verifyPersonaBundle(join(tmpdir(), "patrol-persona-absent-xyz"))).kind).toBe(
    "failure",
  );
});

test("a bundle with no manifest, or one that is not a manifest, is invalid-bundle (#33)", async () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-persona-bundle-"));
  try {
    const write = (name: string, text: string): void => {
      const dir = join(root, name);
      mkdirSync(join(dir, "agents"), { recursive: true });
      writeFileSync(join(dir, "agents", "developer.md"), "# developer\n");
      if (text !== "") writeFileSync(join(dir, "plugin.json"), text);
      return;
    };

    // No plugin.json at all: a bundle is the manifest plus its content, never content alone.
    write("absent", "");
    expect((await verifyPersonaBundle(join(root, "absent"))).kind).toBe("invalid-bundle");

    // A plugin.json that does not parse, and one that parses into the wrong shape.
    write("unparsable", "{not json");
    expect((await verifyPersonaBundle(join(root, "unparsable"))).kind).toBe("invalid-bundle");
    write("wrong-shape", JSON.stringify({ name: "Bad Name", version: "1", digest: "nope" }));
    expect((await verifyPersonaBundle(join(root, "wrong-shape"))).kind).toBe("invalid-bundle");

    // The control: the same tree with a well-formed manifest reaches the digest, so the cases above are about it.
    const ok = JSON.stringify({
      name: "developer",
      version: "0.0.0",
      digest: `sha256:${"a".repeat(64)}`,
      agents: AGENTS,
    });
    write("well-formed", ok);
    expect((await verifyPersonaBundle(join(root, "well-formed"))).kind).toBe("digest-mismatch");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the loader resolves the agents map of a pinned bundle (A1a)", async () => {
  const loaded = await loadPersonaBundle(BUNDLE);
  expect(loaded.kind).toBe("ok");
  if (loaded.kind !== "ok") return;
  expect(loaded.name).toBe("developer");
  expect(loaded.agents.get("developer")).toContain("You implement one approved change");
  expect(loaded.skills.size).toBe(0);
  expect(loaded.digest).toBe(
    JSON.parse(readFileSync(join(BUNDLE, "plugin.json"), "utf8")).digest as string,
  );
});

test("a mapped path that names nothing loadable is invalid-bundle, with zero persistent effect (A1a)", async () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-persona-load-"));
  const listing = (): string[] => {
    const out: string[] = [];
    const walk = (current: string): void => {
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const full = join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else out.push(full);
      }
    };
    walk(root);
    return out.sort();
  };
  try {
    const dir = join(root, "bundle");
    mkdirSync(join(dir, "agents"), { recursive: true });
    writeFileSync(join(dir, "agents", "developer.md"), "# developer\n");
    // The digest must be correct: the refusal under test is the missing mapped target, not a mismatch.
    const shape = {
      name: "developer",
      version: "0.0.0",
      agents: { developer: "agents/missing.md" },
    };
    const draft = new Map([
      ["plugin.json", JSON.stringify({ ...shape, digest: DIGEST })],
      ["agents/developer.md", "# developer\n"],
    ]);
    const manifest = { ...shape, digest: computePersonaDigest(draft) };
    writeFileSync(join(dir, "plugin.json"), JSON.stringify(manifest));
    const before = listing();
    expect((await loadPersonaBundle(dir)).kind).toBe("invalid-bundle");
    // The refusal wrote nothing: the tree is byte-identical to before the load.
    expect(listing()).toEqual(before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a bundle file above the size cap is a failure, never a silent skip (A1a)", async () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-persona-size-"));
  try {
    const dir = join(root, "bundle");
    mkdirSync(join(dir, "agents"), { recursive: true });
    writeFileSync(join(dir, "agents", "developer.md"), "# developer\n");
    writeFileSync(
      join(dir, "plugin.json"),
      JSON.stringify({ name: "developer", version: "0.0.0", digest: DIGEST, agents: AGENTS }),
    );
    writeFileSync(join(dir, "agents", "big.md"), "x".repeat(MAX_BUNDLE_FILE_BYTES + 1));
    expect((await readPersonaBundle(dir)).kind).toBe("failure");
    expect((await loadPersonaBundle(dir)).kind).toBe("failure");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
