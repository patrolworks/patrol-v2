import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { teardownGate } from "../../scripts/acceptance/harness.ts";

/**
 * #41: a teardown that fails and leaves the sandbox is a gate with a redacted reason, never a swallowed promise. The
 * branch was untested because the instrument builds its own runtime; this drives the branch itself, with a real
 * directory on disk and a real thrown error.
 */
test("a failed teardown that leaves the sandbox records a fail gate with the redacted reason (#41)", () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-teardown-gate-"));
  try {
    // The path is the test's own, never a shared temporary directory: the redaction is what is being proved, not the
    // location of a machine's temp.
    const secret = join(root, "secret-place");
    mkdirSync(join(root, "group-stop-c1"));
    const gate = teardownGate(
      root,
      "group-stop-c1",
      new Error(`rm failed under ${secret}`),
      (text) => String(text).split(secret).join("<path>"),
    );
    expect(gate).not.toBeNull();
    expect(gate).toMatchObject({ name: "group-stop-teardown", verdict: "fail" });
    expect(gate?.reason).toContain("destroy failed:");
    expect(gate?.reason).not.toContain(secret);
    expect(gate?.reason).toContain("<path>");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a teardown that fails with the sandbox already gone records nothing (#41)", () => {
  const root = mkdtempSync(join(tmpdir(), "patrol-teardown-gone-"));
  try {
    expect(teardownGate(root, "group-stop-c1", new Error("second destroy"), String)).toBeNull();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
