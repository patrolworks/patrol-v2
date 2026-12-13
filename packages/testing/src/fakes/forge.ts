import type { BranchRef, CiPort, CiVerdict, ForgePort } from "@patrolworks/orchestrator";

/** The deterministic forge of F1b2a: it records the branch it was asked to publish and creates nothing. */
export class FakeForge implements ForgePort {
  readonly published: { repo: string; baseSha: string; branch: string; head: string }[] = [];
  failNext = false;

  async publish(input: {
    repo: string;
    baseSha: string;
    branch: string;
    head: string;
  }): Promise<BranchRef> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("the fake forge refused the publish");
    }
    this.published.push({ ...input });
    return { branch: input.branch, head: input.head };
  }
}

/** The deterministic CI of F1b2a: one configured verdict, never wall-clock. */
export class FakeCi implements CiPort {
  verdict_: CiVerdict = "success";
  readonly calls: { cardId: string; stage: string; head: string | null }[] = [];

  async verdict(input: { cardId: string; stage: string; head: string | null }): Promise<CiVerdict> {
    this.calls.push({ ...input });
    return this.verdict_;
  }
}
