import { expect, test } from "bun:test";
import { doctorExit, renderDoctor } from "@patrolworks/platform";

test("the renderer is pure and covers the tri-state", () => {
  expect(
    renderDoctor([
      { name: "config", status: "yes" },
      { name: "runtime", status: "no", detail: "not running" },
      { name: "probe", status: "unknown" },
    ]),
  ).toEqual(["yes config", "no runtime: not running", "unknown probe"]);
});

test("only yes passes: no and unknown fail", () => {
  expect(doctorExit([{ name: "a", status: "yes" }])).toBe(0);
  expect(doctorExit([{ name: "a", status: "no" }])).toBe(1);
  expect(doctorExit([{ name: "a", status: "unknown" }])).toBe(1);
});
