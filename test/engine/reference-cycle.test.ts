import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Manifest } from "@patrolworks/contract";
import { runReferenceCycle } from "@patrolworks/orchestrator";
import { systemClock } from "@patrolworks/platform";
import { FakeEngine } from "@patrolworks/testing";

const MANIFEST = resolve(import.meta.dir, "../support/reference-extension/manifest.json");

const rig = () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-reference-"));
  const layout = join(dir, "layout.bin");
  writeFileSync(layout, "the reference OCI layout\n");
  const digest = `sha256:${createHash("sha256").update("the reference OCI layout\n").digest("hex")}`;
  const envFile = join(dir, "env");
  writeFileSync(envFile, "REFERENCE_TOKEN=synthetic\n", { mode: 0o600 });
  chmodSync(envFile, 0o600);
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as Manifest;
  return {
    dir,
    layout,
    digest,
    envFile,
    manifest,
    endpointPath: join(dir, "endpoints.json"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
};

const cycle = (r: ReturnType<typeof rig>, engine = new FakeEngine()) =>
  runReferenceCycle({
    engine,
    layout: r.layout,
    digest: r.digest,
    manifest: r.manifest,
    envFile: r.envFile,
    endpointPath: r.endpointPath,
    namespace: "acceptance",
    clock: systemClock,
    healthTimeoutMs: 2_000,
    pollMs: 5,
  });

test("the reference cycle installs, healths, writes the 0600 endpoint, runs and removes with zero residue", async () => {
  const r = rig();
  try {
    const result = await cycle(r);
    if (result.kind !== "ok") throw new Error(`${result.code}: ${result.reason}`);
    expect(result.evidence.steps).toEqual([
      "load",
      "create",
      "start",
      "health",
      "endpoint",
      "run",
      "stop",
      "remove",
    ]);
    expect(result.evidence.endpoint.mode).toBe("0600");
    expect(result.evidence.residue).toBe(0);
    expect(await new FakeEngine().list("acceptance")).toEqual([]);
  } finally {
    r.cleanup();
  }
});

test("a registry layout and a residue are typed refusals, and the cycle cleans up", async () => {
  const r = rig();
  try {
    const registry = await runReferenceCycle({
      engine: new FakeEngine(),
      layout: "docker.io/library/alpine:latest",
      digest: r.digest,
      manifest: r.manifest,
      envFile: r.envFile,
      endpointPath: r.endpointPath,
      namespace: "acceptance",
      clock: systemClock,
    });
    expect(registry).toMatchObject({ kind: "refused", code: "registry-ref" });
    const residueEngine = new FakeEngine();
    residueEngine.residue = true;
    const residue = await cycle(r, residueEngine);
    expect(residue).toMatchObject({ kind: "refused", code: "residue" });
  } finally {
    r.cleanup();
  }
});
