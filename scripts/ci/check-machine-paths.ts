/**
 * No machine paths in a public repository (T14, failure class 20).
 *
 * Reads every tracked file (`git ls-files -z`, so no name is quoted or mangled), fails on user home paths and machine
 * temporary directories, and reports its coverage. A tracked file that cannot be read is a failure, never a skip; a
 * binary file is counted and listed. A scan that read zero text files fails.
 *
 * Usage: bun scripts/ci/check-machine-paths.ts [repository root]
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { argv, exit } from "node:process";
import { checkoutGitEnv } from "@patrolworks/platform";

const root = argv[2] ?? ".";
// Each pattern is built from parts, so this file does not match itself; the label is the diagnostic.
const PATTERNS: [string, RegExp][] = [
  ["a macOS home path", new RegExp(["/", "Users/[A-Za-z0-9._-]+"].join(""))],
  ["a Linux home path", new RegExp(["/", "home/[A-Za-z0-9._-]+"].join(""))],
  ["a Windows home path", /[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+/],
  ["a macOS temporary path", new RegExp(["/", "private/tmp/"].join(""))],
  ["a macOS per-user temporary folder", new RegExp(["/", "var/folders/"].join(""))],
  // A shared temporary directory: that path belongs to the machine, not to the repository, and another process owns
  // it. The leading class keeps a repository path such as `test/tmp/` from matching.
  ["a shared temporary directory", new RegExp(["([^A-Za-z0-9._-]|^)", "/", "tmp/"].join(""))],
  ["a folder of the operator's home", /~\/(Development|Backups|Desktop|Documents|Downloads)\b/],
  ["the operator's Patrol data path", new RegExp(["~/", "\\.local/share/patrol"].join(""))],
];

function main(): number {
  // Hermetic git environment (audit #50): the scan must not inherit the CI job's GIT_DIR or config steering.
  const listed = execFileSync("git", ["-C", root, "ls-files", "-z"], {
    env: checkoutGitEnv(process.env.HOME ?? ""),
  });
  const names = listed
    .toString("utf8")
    .split("\u0000")
    .filter((name) => name !== "");
  const errors: string[] = [];
  const binary: string[] = [];
  let read = 0;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  for (const name of names) {
    let data: Buffer;
    try {
      data = readFileSync(join(root, name));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "error";
      errors.push(`${name}: tracked but unreadable (${code})`);
      continue;
    }
    let text: string;
    try {
      text = decoder.decode(data);
    } catch {
      binary.push(name);
      continue;
    }
    read += 1;
    text.split(/\r?\n/).forEach((line, index) => {
      for (const [label, pattern] of PATTERNS)
        if (pattern.test(line)) errors.push(`${name}:${index + 1}: ${label}`);
    });
  }
  for (const name of binary) console.log(`machine paths: binary, not scanned: ${name}`);
  for (const error of errors) console.log(`machine paths: ${error}`);
  console.log(
    `machine paths: ${names.length} tracked, ${read} read, ${binary.length} binary, ${errors.length} findings`,
  );
  if (read === 0) {
    console.log("machine paths: no text file was read; the scan proves nothing");
    return 1;
  }
  return errors.length > 0 ? 1 : 0;
}

exit(main());
