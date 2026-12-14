import { expect, test } from "bun:test";
import { negotiate } from "@patrolworks/contract";

const use = (over: Record<string, unknown> = {}) => ({
  kind: "harness" as const,
  name: "primary",
  version: "1.2.0",
  cardinality: "one" as const,
  optional: false,
  ...over,
});
const offer = (extension: string, over: Record<string, unknown> = {}) => ({
  extension,
  offer: { kind: "harness" as const, name: "primary", version: "1.4.0", ...over },
});

test("the negotiation table: 0/1/many providers, explicit selection and the optional absence", () => {
  // 0 providers, required -> refused.
  expect(negotiate({ offers: [], uses: [use()], selection: [] }).uses[0]?.status).toBe("refused");
  // 0 providers, optional -> absent.
  expect(
    negotiate({ offers: [], uses: [use({ optional: true })], selection: [] }).uses[0]?.status,
  ).toBe("absent");
  // 1 candidate, no selection -> refused (never automatic).
  expect(negotiate({ offers: [offer("a")], uses: [use()], selection: [] }).uses[0]?.status).toBe(
    "refused",
  );
  // 1 candidate, explicit -> selected.
  expect(
    negotiate({
      offers: [offer("a")],
      uses: [use()],
      selection: [{ kind: "harness", name: "primary", extension: "a" }],
    }).uses[0]?.status,
  ).toBe("selected");
  // many candidates, explicit one -> selected.
  expect(
    negotiate({
      offers: [offer("a"), offer("b")],
      uses: [use()],
      selection: [{ kind: "harness", name: "primary", extension: "b" }],
    }).uses[0]?.status,
  ).toBe("selected");
  // optional with candidates and no selection -> absent, even with 1+ candidates.
  expect(
    negotiate({ offers: [offer("a")], uses: [use({ optional: true })], selection: [] }).uses[0]
      ?.status,
  ).toBe("absent");
  // cardinality one with two selections -> refused.
  const two = negotiate({
    offers: [offer("a"), offer("b")],
    uses: [use()],
    selection: [
      { kind: "harness", name: "primary", extension: "a" },
      { kind: "harness", name: "primary", extension: "b" },
    ],
  });
  expect(two.uses[0]?.status).toBe("refused");
  if (two.uses[0]?.status === "refused") expect(two.uses[0].code).toBe("cardinality");
});

test("a wrong major refuses and names both versions", () => {
  const result = negotiate({
    offers: [offer("a", { version: "2.0.0" })],
    uses: [use({ version: "1.2.0" })],
    selection: [{ kind: "harness", name: "primary", extension: "a" }],
  });
  expect(result.ok).toBe(false);
  const first = result.uses[0];
  if (first?.status !== "refused") throw new Error("expected a refusal");
  expect(first.code).toBe("major-mismatch");
  expect(first.reason).toContain("2.0.0");
  expect(first.reason).toContain("1.2.0");
});

test("a selection of an extension that offers another kind is a kind mismatch", () => {
  const result = negotiate({
    offers: [{ extension: "a", offer: { kind: "forge", name: "local", version: "1.0.0" } }],
    uses: [use()],
    selection: [{ kind: "harness", name: "primary", extension: "a" }],
  });
  const first = result.uses[0];
  if (first?.status !== "refused") throw new Error("expected a refusal");
  expect(first.code).toBe("kind-mismatch");
});

test("a cardinality many use selects several compatible extensions", () => {
  const result = negotiate({
    offers: [offer("a"), offer("b")],
    uses: [use({ cardinality: "many", version: "1.0.0" })],
    selection: [
      { kind: "harness", name: "primary", extension: "a" },
      { kind: "harness", name: "primary", extension: "b" },
    ],
  });
  const first = result.uses[0];
  expect(first?.status).toBe("selected");
  if (first?.status === "selected")
    expect(first.selected.map((item) => item.extension)).toEqual(["a", "b"]);
});
