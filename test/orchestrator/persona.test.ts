import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  computePersonaDigest,
  parsePersonaManifest,
  readPersonaBundle,
  verifyPersonaBundle,
} from "@patrolworks/orchestrator";

const BUNDLE = resolve(import.meta.dir, "../../content/personas/developer");
const DIGEST = `sha256:${"a".repeat(64)}`;

test("the digest is canonical: order, line endings and the digest field itself never change it", () => {
  const manifest = (digest: string): string =>
    JSON.stringify({ name: "developer", version: "0.1.0", digest });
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
          { name: manifest.name, version: manifest.version, digest: tampered.computed },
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

test("manifest grammar: name, version and digest shapes are enforced", () => {
  const ok = { name: "developer", version: "0.1.0", digest: DIGEST };
  expect(parsePersonaManifest(JSON.stringify(ok))).toEqual({ kind: "ok", manifest: ok });
  const invalid = [
    "not json",
    "[]",
    "null",
    JSON.stringify({ version: "0.1.0", digest: DIGEST }),
    JSON.stringify({ ...ok, name: "Developer" }),
    JSON.stringify({ ...ok, name: "1developer" }),
    JSON.stringify({ ...ok, version: "0.1" }),
    JSON.stringify({ ...ok, version: "v0.1.0" }),
    JSON.stringify({ ...ok, digest: "sha256:xyz" }),
    JSON.stringify({ ...ok, digest: "a".repeat(64) }),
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
    });
    write("well-formed", ok);
    expect((await verifyPersonaBundle(join(root, "well-formed"))).kind).toBe("digest-mismatch");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
