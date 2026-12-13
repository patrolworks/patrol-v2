import { expect } from "bun:test";
import type { ProcessPort, Unit } from "@patrolworks/platform";
import { unitEnv } from "@patrolworks/platform";

/** The same process-port assertions run against the fake and the real implementation. */
export async function assertProcessContract(port: ProcessPort, unit: Unit): Promise<void> {
  const child = port.spawn(unit, unitEnv(unit));
  try {
    expect(child.pid).toBeGreaterThan(0);
    expect(port.groupAlive(child)).toBe(true);
    expect(() => port.signalGroup({ ...child, identity: "bogus" }, "SIGTERM")).toThrow();
    expect(port.groupAlive(child)).toBe(true);
  } finally {
    port.signalGroup(child, "SIGKILL");
    await child.exited;
  }
  expect(port.groupAlive(child)).toBe(false);
}
