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

const epermPort = (stats: string[] | null): { port: RealProcessPort; calls: number[] } => {
  const calls: number[] = [];
  const port = new RealProcessPort({
    probe: () => ({ kind: "identity", identity: "Sun Dec 13 18:00:00 2026" }),
    groupStats: () => stats,
    kill: (pid) => {
      calls.push(pid);
      throw Object.assign(new Error("kill() failed: EPERM"), { code: "EPERM" });
    },
  });
  return { port, calls };
};

const groupChild = (pid: number) => ({
  pid,
  identity: "Sun Dec 13 18:00:00 2026",
  exited: Promise.resolve(0),
});

test("an EPERM group signal is a typed failure, never a stream of PID signals", () => {
  const { port, calls } = epermPort(["S"]);
  const child = groupChild(4242);
  expect(() => port.signalGroup(child, "SIGTERM")).toThrow(/refused SIGTERM/);
  expect(() => port.groupAlive(child)).toThrow(/cannot signal/);
  expect(calls).toEqual([-4242, -4242]);
});

test("an EPERM from an empty group is gone, with no signal", () => {
  const { port, calls } = epermPort([]);
  expect(port.groupAlive(groupChild(4243))).toBe(false);
  expect(calls).toEqual([-4243]);
});

test("an EPERM from a zombie-only group is gone, with no signal", () => {
  const { port, calls } = epermPort(["Z", "Z+"]);
  expect(port.groupAlive(groupChild(4244))).toBe(false);
  expect(calls).toEqual([-4244]);
});

test("an EPERM from a group with a live member is a typed failure, never a signal", () => {
  const { port, calls } = epermPort(["S", "Z"]);
  expect(() => port.groupAlive(groupChild(4245))).toThrow(/cannot signal/);
  expect(calls).toEqual([-4245]);
});

test("an EPERM from a group that vanished before the read is gone, with no signal", () => {
  const { port, calls } = epermPort(null);
  expect(port.groupAlive(groupChild(4246))).toBe(false);
  expect(calls).toEqual([-4246]);
});

test("a group table that throws is a typed failure, never gone", () => {
  // The real `ps` read throws when it cannot list the group; the port must not read that as an empty group (#25).
  const calls: number[] = [];
  const port = new RealProcessPort({
    probe: () => ({ kind: "identity", identity: "Sun Dec 13 18:00:00 2026" }),
    groupStats: () => {
      throw new Error("ps could not list the members of process group 4247");
    },
    kill: (pid) => {
      calls.push(pid);
      throw Object.assign(new Error("kill() failed: EPERM"), { code: "EPERM" });
    },
  });
  const child = groupChild(4247);
  expect(() => port.groupAlive(child)).toThrow(/could not list the members/);
  expect(calls).toEqual([-4247]);
});

test("an EPERM with an exiting member is present, not a refusal (the macOS E flag)", () => {
  const { port, calls } = epermPort(["?NE"]);
  expect(port.groupAlive(groupChild(4247))).toBe(true);
  expect(calls).toEqual([-4247]);
});

test("an EPERM with only zombies and exiting members keeps polling", () => {
  const { port, calls } = epermPort(["Z", "E"]);
  expect(port.groupAlive(groupChild(4248))).toBe(true);
  expect(calls).toEqual([-4248]);
});

test("an EPERM with a live and an exiting member is still a typed failure", () => {
  const { port, calls } = epermPort(["S", "?NE"]);
  expect(() => port.groupAlive(groupChild(4249))).toThrow(/cannot signal/);
  expect(calls).toEqual([-4249]);
});

test("signalGroup applies the same all-exiting rule as the probe (#48)", () => {
  // An EPERM group whose members are all exiting (macOS `E`) has nothing live to signal: the signal returns quietly,
  // like the probe's "gone", and it is never a typed refusal.
  const { port, calls } = epermPort(["Z", "?NE"]);
  expect(() => port.signalGroup(groupChild(4250), "SIGTERM")).not.toThrow();
  expect(calls).toEqual([-4250]);
});
