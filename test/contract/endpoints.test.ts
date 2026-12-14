import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type EndpointFile, readEndpoints, writeEndpoints } from "@patrolworks/contract";

const file: EndpointFile = {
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
};

const rig = () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-endpoints-"));
  return {
    dir,
    path: join(dir, "endpoints.json"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
};

test("the writer writes 0600 atomically and the reader reads the same file", async () => {
  const r = rig();
  try {
    expect(await writeEndpoints(r.path, file)).toEqual({ kind: "ok" });
    const read = await readEndpoints(r.path);
    expect(read).toEqual({ kind: "ok", file });
  } finally {
    r.cleanup();
  }
});

test("a 0644 file, a dangling ancestor or an unknown key is a typed refusal", async () => {
  const r = rig();
  try {
    await writeEndpoints(r.path, file);
    chmodSync(r.path, 0o644);
    expect(await readEndpoints(r.path)).toMatchObject({ kind: "invalid", code: "mode" });
    chmodSync(r.path, 0o600);
    const dangling = join(r.dir, "dangling");
    symlinkSync(join(r.dir, "missing"), dangling);
    expect(await readEndpoints(join(dangling, "endpoints.json"))).toMatchObject({
      kind: "invalid",
      code: "ancestor",
    });
    const bad = join(r.dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ version: 1, endpoints: [], extra: true }), { mode: 0o600 });
    expect(await readEndpoints(bad)).toMatchObject({ kind: "invalid", code: "schema" });
  } finally {
    r.cleanup();
  }
});

test("an endpoint URL with credentials is refused by the writer", async () => {
  const r = rig();
  try {
    const write = await writeEndpoints(r.path, {
      version: 1,
      endpoints: [
        {
          kind: "harness",
          name: "primary",
          provider: "a",
          major: 1,
          url: "http://user:pass@127.0.0.1:1",
        },
      ],
    });
    expect(write.kind).toBe("invalid");
  } finally {
    r.cleanup();
  }
});
