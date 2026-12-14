import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Manifest } from "@patrolworks/contract";
import { runReferenceCycle } from "@patrolworks/orchestrator";
import { DockerEngine, systemClock } from "@patrolworks/platform";
import { assertEngineContract } from "@patrolworks/testing";

const ENABLED = process.env.PATROL_DOCKER === "1";
const EXTENSION = resolve(import.meta.dir, "../support/reference-extension");
const docker = Bun.which("docker") ?? "";

test.skipIf(!ENABLED)(
  "the docker engine follows the shared contract and the reference cycle",
  async () => {
    if (docker === "") throw new Error("docker is not on PATH for the engine job");
    const dir = mkdtempSync(join(tmpdir(), "patrol-engine-docker-"));
    try {
      cpSync(EXTENSION, dir, { recursive: true });
      const image = `patrol/reference:test-${process.pid}`;
      const build = Bun.spawnSync([docker, "build", "-t", image, dir], {
        stdout: "pipe",
        stderr: "pipe",
      });
      if (build.exitCode !== 0)
        throw new Error(`docker build failed: ${build.stderr.toString().slice(0, 300)}`);
      const layout = join(dir, "layout.tar");
      const save = Bun.spawnSync([docker, "save", "-o", layout, image], {
        stdout: "pipe",
        stderr: "pipe",
      });
      if (save.exitCode !== 0)
        throw new Error(`docker save failed: ${save.stderr.toString().slice(0, 300)}`);
      const digest = `sha256:${createHash("sha256").update(readFileSync(layout)).digest("hex")}`;
      const envFile = join(dir, "env");
      writeFileSync(envFile, "REFERENCE_TOKEN=synthetic\n", { mode: 0o600 });
      chmodSync(envFile, 0o600);
      const engine = new DockerEngine({ binary: docker });
      await assertEngineContract(engine, {
        layout,
        digest,
        envFile,
        healthTimeoutPolls: 120,
        runArgv: [
          "bun",
          "-e",
          'const r = await fetch("http://127.0.0.1:8080/records"); console.log(JSON.stringify(await r.json()))',
        ],
      });
      const manifest = JSON.parse(
        readFileSync(join(EXTENSION, "manifest.json"), "utf8"),
      ) as Manifest;
      const cycle = await runReferenceCycle({
        engine: new DockerEngine({ binary: docker }),
        layout,
        digest,
        manifest,
        envFile,
        endpointPath: join(dir, "endpoints.json"),
        namespace: `reference-${process.pid}`,
        clock: systemClock,
        healthTimeoutMs: 20_000,
        pollMs: 200,
        runArgv: [
          "bun",
          "-e",
          'const r = await fetch("http://127.0.0.1:8080/records"); console.log(JSON.stringify(await r.json()))',
        ],
      });
      if (cycle.kind !== "ok") throw new Error(`${cycle.code}: ${cycle.reason}`);
      expect(cycle.evidence.residue).toBe(0);
      expect(statSync(join(dir, "endpoints.json")).mode & 0o777).toBe(0o600);
      Bun.spawnSync([docker, "image", "rm", image], { stdout: "pipe", stderr: "pipe" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  120_000,
);
