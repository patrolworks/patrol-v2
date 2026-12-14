import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppleEngine } from "@patrolworks/platform";
import { assertEngineContract } from "@patrolworks/testing";

/**
 * The authorized Apple suite (docs/runbooks/apple-engine.md): the runner supplies the local layout and its digest
 * after a `container` build/save on the dedicated Mac; the same engine contract and residue proof run against the
 * Apple adapter. It never runs on a pull request or a fork, and it never prunes an installation it did not create.
 */
const layout = process.env.PATROL_APPLE_LAYOUT ?? "";
const digest = process.env.PATROL_APPLE_DIGEST ?? "";
const binary = process.env.PATROL_APPLE_BINARY ?? Bun.which("container") ?? "";
const ENABLED = process.env.PATROL_APPLE === "1" && layout !== "" && digest !== "" && binary !== "";

test.skipIf(!ENABLED)(
  "the apple engine follows the shared contract",
  async () => {
    const dir = mkdtempSync(join(tmpdir(), "patrol-apple-"));
    try {
      const envFile = join(dir, "env");
      writeFileSync(envFile, "REFERENCE_TOKEN=synthetic\n", { mode: 0o600 });
      chmodSync(envFile, 0o600);
      const engine = new AppleEngine({ binary });
      await assertEngineContract(engine, {
        layout,
        digest,
        envFile,
        healthTimeoutPolls: 120,
      });
      expect(await engine.list(`contract-${process.pid}`)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  180_000,
);
