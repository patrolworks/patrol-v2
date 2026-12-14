import { expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensureApiToken } from "@patrolworks/patrol";

/**
 * #46: the temp file and the target are both the caller's business. The review's two conditions, as far as they can be
 * driven without mocking `unlink`:
 *
 * 1. an existing, complete token is a no-op create — the EEXIST path — and nothing of the caller's is touched;
 * 2. a directory the process cannot write is a typed `failure`, never a silent success and never a leftover.
 */
test("an existing token is a no-op create and leaves no temp of its own (#46)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-token-eexist-"));
  try {
    const path = join(dir, "api-token");
    const first = await ensureApiToken(path);
    expect(first.kind).toBe("ok");
    const before = readFileSync(path, "utf8");
    const again = await ensureApiToken(path);
    expect(again).toMatchObject({ kind: "ok", created: false });
    // The caller's file is byte-identical, and no temp survives beside it.
    expect(readFileSync(path, "utf8")).toBe(before);
    expect(readdirSync(dir).filter((name) => name.includes(".create-"))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a directory that cannot be written is a typed failure, never a silent success (#46)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-token-readonly-"));
  try {
    const path = join(dir, "api-token");
    chmodSync(dir, 0o500);
    try {
      const result = await ensureApiToken(path);
      expect(result).toEqual({ kind: "failure" });
      // And nothing was written while the directory was closed.
      expect(readdirSync(dir).filter((name) => name.includes("api-token"))).toEqual([]);
    } finally {
      chmodSync(dir, 0o700);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
