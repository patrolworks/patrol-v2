import { expect, test } from "bun:test";
import { parseManifest } from "@patrolworks/contract";

const manifest = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    schema: 1,
    name: "@example/consumer",
    version: "0.1.0",
    offers: [],
    uses: [
      { kind: "harness", name: "primary", version: "1.2.0", cardinality: "one", optional: false },
    ],
    ...over,
  });

test("the closed manifest parses with offers and uses, and the version is semantic", () => {
  const read = parseManifest(
    manifest({
      offers: [{ kind: "harness", name: "claude", version: "1.4.0" }],
      uses: [
        { kind: "harness", name: "primary", version: "1.2.0", cardinality: "one", optional: false },
        { kind: "forge", name: "local", version: "1.0.0", cardinality: "many", optional: true },
      ],
    }),
  );
  expect(read.kind).toBe("ok");
});

test("an unknown key, a foreign schema and a bad version are refused", () => {
  expect(parseManifest(manifest({ extra: true })).kind).toBe("invalid");
  expect(parseManifest(manifest({ schema: 2 })).kind).toBe("invalid");
  expect(parseManifest(manifest({ version: "v0.1" })).kind).toBe("invalid");
});

test("an extension id in use.kind or use.name is refused with its own message", () => {
  const kind = parseManifest(
    manifest({
      uses: [
        {
          kind: "@example/claude",
          name: "primary",
          version: "1.0.0",
          cardinality: "one",
          optional: false,
        },
      ],
    }),
  );
  expect(kind.kind).toBe("invalid");
  if (kind.kind === "invalid")
    expect(kind.errors.join(" ")).toContain("uses[0].kind is an extension id");
  const name = parseManifest(
    manifest({
      uses: [
        {
          kind: "harness",
          name: "@example/claude",
          version: "1.0.0",
          cardinality: "one",
          optional: false,
        },
      ],
    }),
  );
  expect(name.kind).toBe("invalid");
  if (name.kind === "invalid")
    expect(name.errors.join(" ")).toContain("uses[0].name is an extension id");
  const unknown = parseManifest(
    manifest({
      uses: [
        { kind: "engine", name: "primary", version: "1.0.0", cardinality: "one", optional: false },
      ],
    }),
  );
  expect(unknown.kind).toBe("invalid");
});

test("a duplicate offer or use is refused", () => {
  expect(
    parseManifest(
      manifest({
        offers: [
          { kind: "harness", name: "claude", version: "1.0.0" },
          { kind: "harness", name: "claude", version: "1.1.0" },
        ],
      }),
    ).kind,
  ).toBe("invalid");
});
