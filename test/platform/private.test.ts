import { expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPrivateFile } from "@patrolworks/platform";

const rig = (): { dir: string; file: string; cleanup: () => void } => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-private-"));
  return {
    dir,
    file: join(dir, "token"),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
};

test("a 0600 regular file is read once, and its value is the trimmed text", async () => {
  const r = rig();
  try {
    writeFileSync(r.file, "synthetic-token\n");
    chmodSync(r.file, 0o600);
    expect(await readPrivateFile(r.file)).toEqual({ kind: "ok", value: "synthetic-token" });
  } finally {
    r.cleanup();
  }
});

test("a 0644 file, a symlink or an empty file is a mode refusal", async () => {
  const r = rig();
  try {
    writeFileSync(r.file, "x");
    chmodSync(r.file, 0o644);
    expect((await readPrivateFile(r.file)).kind).toBe("mode");
    chmodSync(r.file, 0o600);
    const link = join(r.dir, "link");
    symlinkSync(r.file, link);
    expect((await readPrivateFile(link)).kind).toBe("mode");
    writeFileSync(r.file, "   \n");
    expect((await readPrivateFile(r.file)).kind).toBe("mode");
  } finally {
    r.cleanup();
  }
});

test("a dangling ancestor is an ancestor refusal, never an absent file", async () => {
  const r = rig();
  try {
    const dangling = join(r.dir, "dangling");
    symlinkSync(join(r.dir, "missing-dir"), dangling);
    expect((await readPrivateFile(join(dangling, "token"))).kind).toBe("ancestor");
  } finally {
    r.cleanup();
  }
});

test("an absent file under a real directory is absent", async () => {
  const r = rig();
  try {
    mkdirSync(join(r.dir, "sub"));
    chmodSync(join(r.dir, "sub"), 0o700);
    expect((await readPrivateFile(join(r.dir, "sub", "none"))).kind).toBe("absent");
  } finally {
    r.cleanup();
  }
});
