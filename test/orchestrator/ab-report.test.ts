import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abReport, usageOf } from "../../scripts/ab-report.ts";

test("the A/B report refuses before any call when the harness is not configured (#A5)", async () => {
  const out = join(mkdtempSync(join(tmpdir(), "patrol-ab-refusal-")), "report.json");
  const missing = await abReport({ binary: undefined, tokenFile: undefined, out });
  expect("refusal" in missing && missing.refusal).toContain("PATROL_CLAUDE_BIN");
  const badToken = await abReport({ binary: process.execPath, tokenFile: join(out, "none"), out });
  expect("refusal" in badToken && badToken.refusal).toContain("token file");
  expect(() => statSync(out)).toThrow();
});

test("the usage parser reads the CLI's JSON envelope and ignores the rest of the log (#A5)", () => {
  expect(usageOf("")).toBe(0);
  expect(usageOf("the answer text\n{not json}\n")).toBe(0);
  expect(
    usageOf(
      '{"type":"result","usage":{"input_tokens":120,"output_tokens":30}}\nmore text\n{"usage":{"input_tokens":5}}\n',
    ),
  ).toBe(155);
});

test("a token file that is not 0600 is refused before the rubric or any call (#A5)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "patrol-ab-token-"));
  try {
    const token = join(dir, "token");
    writeFileSync(token, `${"a".repeat(64)}\n`, { mode: 0o644 });
    const out = join(dir, "report.json");
    const result = await abReport({ binary: process.execPath, tokenFile: token, out });
    expect("refusal" in result && result.refusal).toContain("the claude token file is");
    expect(() => statSync(out)).toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
