import { expect, test } from "bun:test";
import { canonicalManifest, type Manifest, manifestDigest } from "@patrolworks/contract";

const base: Manifest = {
  schema: 1,
  name: "@example/consumer",
  version: "0.1.0",
  offers: [{ kind: "harness", name: "claude", version: "1.4.0" }],
  uses: [{ kind: "forge", name: "local", version: "1.0.0", cardinality: "many", optional: true }],
};

test("the canonical text sorts object keys and keeps the array order", () => {
  const reordered = {
    uses: base.uses,
    version: base.version,
    offers: base.offers,
    name: base.name,
    schema: 1,
  } as Manifest;
  expect(canonicalManifest(reordered)).toBe(canonicalManifest(base));
});

test("the digest vectors: the same manifest has one sha256, a changed offer another", () => {
  expect(manifestDigest(base)).toBe(
    "sha256:b91a508c06639e5ecaf6078f51951af3af17c638f72c4dc92d6cabacaf51a932",
  );
  const first = base.offers[0];
  if (first === undefined) throw new Error("the base manifest has no offer");
  const changed: Manifest = { ...base, offers: [{ ...first, version: "1.5.0" }] };
  expect(manifestDigest(changed)).toBe(
    "sha256:4b855bdcd501680658a1fd12ad8a624ba7b6656b172913e885075cea8950ddb1",
  );
  expect(manifestDigest(changed)).not.toBe(manifestDigest(base));
});
