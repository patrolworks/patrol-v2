import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertEngineContract, FakeEngine } from "@patrolworks/testing";

const rig = () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-engine-"));
  const layout = join(dir, "layout.bin");
  writeFileSync(layout, "the local layout\n");
  const digest = `sha256:${createHash("sha256").update("the local layout\n").digest("hex")}`;
  const envFile = join(dir, "env");
  writeFileSync(envFile, "REFERENCE_TOKEN=synthetic\n", { mode: 0o600 });
  chmodSync(envFile, 0o600);
  return { layout, digest, envFile, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
};

test("the fake engine follows the shared engine contract", async () => {
  const r = rig();
  try {
    await assertEngineContract(new FakeEngine(), r);
  } finally {
    r.cleanup();
  }
});

test("the fake engine proves a residue and a duplicate create", async () => {
  const r = rig();
  try {
    const engine = new FakeEngine();
    const loaded = await engine.load(r.layout, r.digest);
    await engine.create({
      name: "a",
      image: loaded.image,
      digest: r.digest,
      namespace: "ns",
      envFile: r.envFile,
      ports: [],
    });
    await expect(
      engine.create({
        name: "a",
        image: loaded.image,
        digest: r.digest,
        namespace: "ns",
        envFile: r.envFile,
        ports: [],
      }),
    ).rejects.toMatchObject({ code: "engine" });
    engine.residue = true;
    await expect(engine.remove("a", "ns")).rejects.toMatchObject({ code: "residue" });
  } finally {
    r.cleanup();
  }
});
