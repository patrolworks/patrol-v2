import type { TaskEnvelope } from "@patrolworks/kernel";
import type { HarnessCommand } from "../runtime/port.ts";

export type { HarnessCommand };

export type HarnessRefusalCode = "token" | "binary" | "version";

/** A harness input refused before any spawn, with the cause kept (A7, A8). */
export class HarnessRefusal extends Error {
  constructor(
    message: string,
    readonly code: HarnessRefusalCode,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "HarnessRefusal";
  }
}

/**
 * A harness adapter builds one stage turn's command from the task and the configured credential; it never decides a
 * turn's status (that comes only from the validated result).
 */
export interface HarnessAdapter {
  readonly name: string;
  command(task: TaskEnvelope): Promise<HarnessCommand>;
  /** The adapter's version, probed with a minimal environment and no credential. */
  version(): Promise<string>;
}
