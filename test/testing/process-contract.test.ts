import { expect, test } from "bun:test";
import { RealProcessPort } from "@patrolworks/platform";
import { assertProcessContract, FakeProcessPort } from "@patrolworks/testing";

const unit = {
  name: "contract",
  argv: [process.execPath, "-e", "setTimeout(() => {}, 60000)"],
  env: {},
  cwd: process.cwd(),
  ports: [],
  stopBudgetMs: 1000,
};

test("the fake process port follows the contract", async () => {
  await assertProcessContract(new FakeProcessPort(), unit);
});

test("the real process port follows the contract", async () => {
  await assertProcessContract(new RealProcessPort(), unit);
});

test("the real port proves a mismatched identity and refuses to signal it", async () => {
  const port = new RealProcessPort();
  const child = port.spawn(unit, {});
  try {
    expect(() => port.signalGroup({ ...child, identity: "bogus" }, "SIGTERM")).toThrow();
  } finally {
    port.signalGroup(child, "SIGKILL");
    await child.exited;
  }
  expect(port.groupAlive(child)).toBe(false);
});

test("an EPERM group signal is a typed failure, never a stream of PID signals", () => {
  const calls: { pid: number; signal: number | string }[] = [];
  const port = new RealProcessPort({
    probe: () => ({ kind: "identity", identity: "Sun Dec 13 18:00:00 2026" }),
    kill: (pid, signal) => {
      calls.push({ pid, signal });
      // The backend models a member that changed: the snapshot PID no longer names ours.
      if (pid < 0) throw Object.assign(new Error("kill() failed: EPERM"), { code: "EPERM" });
    },
  });
  const child = {
    pid: 4242,
    identity: "Sun Dec 13 18:00:00 2026",
    exited: Promise.resolve(0),
  };
  expect(() => port.signalGroup(child, "SIGTERM")).toThrow(/refused SIGTERM/);
  expect(() => port.groupAlive(child)).toThrow(/cannot be proven/);
  expect(calls.map((call) => call.pid)).toEqual([-4242, -4242]);
  expect(calls.every((call) => call.pid < 0)).toBe(true);
});

test("an EPERM from a zombie-only group is gone, with no signal", () => {
  const calls: number[] = [];
  const port = new RealProcessPort({
    probe: () => ({ kind: "gone" }),
    kill: (pid) => {
      calls.push(pid);
      throw Object.assign(new Error("kill() failed: EPERM"), { code: "EPERM" });
    },
  });
  const child = {
    pid: 4243,
    identity: "Sun Dec 13 18:00:00 2026",
    exited: Promise.resolve(0),
  };
  expect(port.groupAlive(child)).toBe(false);
  expect(calls).toEqual([-4243]);
});
