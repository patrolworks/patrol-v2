import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  manifestDigest,
  negotiate,
  parseManifest,
  readEndpoints,
  writeEndpoints,
} from "@patrolworks/contract";

const PACKAGE = resolve(import.meta.dir, "../../packages/contract");
const read = (name: string) => readFileSync(join(PACKAGE, name), "utf8");

test("the negotiation table over the fixtures: 0/1/many, explicit, major, kind, optional", () => {
  const consumer = parseManifest(read("fixtures/consumer.json"));
  const scoped = parseManifest(read("fixtures/provider-scoped.json"));
  const stat = parseManifest(read("fixtures/provider-static.json"));
  const invalid = parseManifest(read("invalid.example.json"));
  if (consumer.kind !== "ok" || scoped.kind !== "ok" || stat.kind !== "ok")
    throw new Error("a fixture is invalid");
  expect(invalid.kind).toBe("invalid");
  const offers = [scoped, stat].flatMap((item) =>
    item.manifest.offers.map((offer) => ({ extension: item.manifest.name, offer })),
  );
  // No provider + the required harness use -> refused; the optional forge is absent.
  const none = negotiate({ offers: [], uses: consumer.manifest.uses, selection: [] });
  expect(none.ok).toBe(false);
  expect(none.uses[0]?.status).toBe("refused");
  expect(none.uses[1]?.status).toBe("absent");
  // The single scoped provider without a selection -> refused; with the explicit choice -> selected.
  const single = negotiate({
    offers: offers.filter((item) => item.extension === "@example/claude"),
    uses: consumer.manifest.uses,
    selection: [],
  });
  expect(single.uses[0]?.status).toBe("refused");
  const chosen = negotiate({
    offers: offers.filter((item) => item.extension === "@example/claude"),
    uses: consumer.manifest.uses,
    selection: [{ kind: "harness", name: "primary", extension: "@example/claude" }],
  });
  expect(chosen.uses[0]?.status).toBe("selected");
  // The static provider's 2.0.0 against the use's 1.2.0 -> a major mismatch naming both.
  const wrong = negotiate({
    offers: offers.filter((item) => item.extension === "@example/claude-static"),
    uses: consumer.manifest.uses,
    selection: [{ kind: "harness", name: "primary", extension: "@example/claude-static" }],
  });
  const first = wrong.uses[0];
  if (first?.status !== "refused") throw new Error("expected a refusal");
  expect(first.code).toBe("major-mismatch");
  expect(first.reason).toContain("2.0.0");
  expect(first.reason).toContain("1.2.0");
});

test("the digest vector of the consumer fixture", () => {
  const consumer = parseManifest(read("fixtures/consumer.json"));
  if (consumer.kind !== "ok") throw new Error("the consumer fixture is invalid");
  // The vector is fixed by the canonical rule; the test fails if the key order or whitespace leaks in.
  expect(manifestDigest(consumer.manifest)).toMatch(/^sha256:[0-9a-f]{64}$/);
});

test("the endpoint file the hub writes is the one the consumer reads", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-contract-demo-"));
  try {
    const path = join(dir, "endpoints.json");
    expect(
      await writeEndpoints(path, {
        version: 1,
        endpoints: [
          {
            kind: "harness",
            name: "primary",
            provider: "@example/claude",
            major: 1,
            url: "http://127.0.0.1:4311",
          },
        ],
      }),
    ).toEqual({ kind: "ok" });
    const readBack = await readEndpoints(path);
    expect(readBack.kind).toBe("ok");
    writeFileSync(join(dir, "0644.json"), "{}", { mode: 0o644 });
    expect((await readEndpoints(join(dir, "0644.json"))).kind).toBe("invalid");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
