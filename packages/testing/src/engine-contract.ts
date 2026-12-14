import { expect } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EnginePort } from "@patrolworks/platform";

export type EngineContractOptions = {
  /** A local OCI layout file (the Docker adapter uses a real `docker save` tar in the engine job). */
  layout: string;
  /** The SHA-256 of the layout file. */
  digest: `sha256:${string}` | string;
  /** A `0600` env file the adapter accepts. */
  envFile: string;
  healthTimeoutPolls?: number;
  /** The call the extension's native API accepts inside the container (adapter-specific). */
  runArgv?: readonly string[];
};

const MISMATCH = `sha256:${"0".repeat(64)}`;

/** The same engine lifecycle runs against the fake and the real adapter (T3). */
export async function assertEngineContract(
  engine: EnginePort,
  options: EngineContractOptions,
): Promise<void> {
  const namespace = `contract-${process.pid}`;
  const foreign = `${namespace}-foreign`;
  const name = "reference";
  // A registry reference and a malformed digest refuse before any resource exists.
  await expect(
    engine.load("docker.io/library/alpine:latest", options.digest),
  ).rejects.toMatchObject({ code: "registry-ref" });
  await expect(engine.load(options.layout, "not-a-digest")).rejects.toMatchObject({
    code: "digest",
  });
  await expect(engine.load(options.layout, MISMATCH)).rejects.toMatchObject({ code: "digest" });
  const loaded = await engine.load(options.layout, options.digest);
  expect(loaded.kind).toBe("loaded");
  // The image is not created before it is loaded; the env file is proven 0600.
  await expect(
    engine.create({
      name: "before-load",
      image: "missing",
      digest: MISMATCH,
      namespace,
      envFile: options.envFile,
      ports: [],
    }),
  ).rejects.toBeDefined();
  const loose = mkdtempSync(join(tmpdir(), "engine-env-"));
  const looseFile = join(loose, "env");
  writeFileSync(looseFile, "A=1\n", { mode: 0o644 });
  chmodSync(looseFile, 0o644);
  try {
    await expect(
      engine.create({
        name: "loose-env",
        image: loaded.image,
        digest: options.digest,
        namespace,
        envFile: looseFile,
        ports: [],
      }),
    ).rejects.toMatchObject({ code: "env-file" });
  } finally {
    rmSync(loose, { recursive: true, force: true });
  }
  // The full lifecycle on this namespace.
  const created = await engine.create({
    name,
    image: loaded.image,
    digest: options.digest,
    namespace,
    envFile: options.envFile,
    ports: [{ container: 8080, host: 0 }],
  });
  expect(created.kind).toBe("created");
  const started = await engine.start(name, namespace);
  expect(started.ports.length).toBe(1);
  let ready = false;
  for (let poll = 0; poll < (options.healthTimeoutPolls ?? 20); poll += 1) {
    const health = await engine.health(name, namespace);
    if (health.kind === "ready") {
      ready = true;
      break;
    }
    if (health.kind === "failed") break;
    await Bun.sleep(10);
  }
  expect(ready).toBe(true);
  const run = await engine.run(name, namespace, options.runArgv ?? ["reference", "records"]);
  expect(run.kind).toBe("ok");
  // A foreign namespace is never touched by this namespace's remove.
  await engine.create({
    name: "foreign",
    image: loaded.image,
    digest: options.digest,
    namespace: foreign,
    envFile: options.envFile,
    ports: [],
  });
  await engine.stop(name, namespace);
  expect(await engine.remove(name, namespace)).toEqual({ kind: "removed" });
  expect(await engine.list(namespace)).toEqual([]);
  expect((await engine.list(foreign)).length).toBe(1);
  await expect(engine.remove(name, namespace)).rejects.toMatchObject({ code: "not-found" });
  await engine.remove("foreign", foreign);
}
