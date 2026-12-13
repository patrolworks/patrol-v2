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
