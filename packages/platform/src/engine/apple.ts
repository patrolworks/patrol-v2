import { DockerEngine, type DockerEngineOptions } from "./docker.ts";

/**
 * The Apple engine skeleton: the same engine contract and reference cycle, spoken to the Apple `container` CLI.
 * The exact command grammar is verified in the authorized suite (docs/runbooks/apple-engine.md); the adapter is
 * wired here so the composition root can select it, and it never probes or prunes an installation it did not
 * create. The suite runs only with PATROL_APPLE=1 on the maintainer's runner.
 */
export class AppleEngine extends DockerEngine {
  constructor(options: DockerEngineOptions) {
    super(options);
  }
}
