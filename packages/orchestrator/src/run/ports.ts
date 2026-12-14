import { initLocalForge, publishToLocalForge, readLocalForgeRef } from "../forge.ts";
import {
  type BranchRef,
  type CiPort,
  CiUnavailable,
  type CiVerdict,
  type ForgePort,
} from "../reconcile/ports.ts";

/**
 * The local forge behind the loop's `ForgePort` (F1d-real, #59): one bare repository on disk, one conditional lease
 * per publish, and no other destination. A publish that the forge refuses is a thrown failure, never a quiet
 * "published" (class 13) — the loop records the turn as failed and the card stops.
 */
export class LocalForgePort implements ForgePort {
  constructor(
    private readonly forgeDir: string,
    private readonly workDir: string,
  ) {}

  async publish(input: {
    repo: string;
    baseSha: string;
    branch: string;
    head: string;
  }): Promise<BranchRef> {
    const initialized = await initLocalForge(this.forgeDir);
    if (initialized.kind !== "ok") throw new Error("the local forge could not be initialized");
    const current = await readLocalForgeRef(this.forgeDir, input.branch);
    if (current.kind === "failure") throw new Error("the local forge ref could not be read");
    const published = await publishToLocalForge({
      forgeDir: this.forgeDir,
      workDir: this.workDir,
      sha: input.head,
      branch: input.branch,
      expectedSha: current.kind === "present" ? current.sha : null,
    });
    if (published.kind !== "published")
      throw new Error(`the local forge did not publish the branch (${published.kind})`);
    return { branch: input.branch, head: published.sha };
  }
}

/**
 * The CI port of a phase that has none (F1, before F4). It never answers a verdict: a run that stopped at
 * `awaiting_ci` records `ci: not-run` in its evidence, and a port that invented `success` would be a false claim
 * (class 13). Any caller that asks is refused with a reason naming the phase.
 */
export class NotRunCi implements CiPort {
  async verdict(_input: Parameters<CiPort["verdict"]>[0]): Promise<CiVerdict> {
    throw new CiUnavailable("there is no CI port before F4; the run records ci: not-run");
  }
}
