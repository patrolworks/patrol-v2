/**
 * The Seen red table proves lines that exist at the head (T17, the PR #9 round).
 *
 * The "## Seen red" section of the body must hold one table with the three header cells of the template and at least
 * one row. Every `path:line` cited in the first cell must be a file of the checked-out tree, and the line must be
 * inside the file: a proof for a line that did not land proves nothing.
 *
 * Reads PR_BODY from the environment.
 *
 * Usage: bun scripts/ci/check-seen-red.ts [repository root]
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { argv, env, exit } from "node:process";

const root = resolve(argv[2] ?? ".");
const SECTION = "## Seen red";
const HEADER = ["line or injected failure", "test", "red result"];
const CITED = /(?<path>[\w./-]*[\w-]\.\w+):(?<line>\d+)/g;

function cells(line: string): string[] | null {
  if (!line.startsWith("|") || !line.endsWith("|")) return null;
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

/** The rows of the Seen red table, or one error. */
function rows(body: string, errors: string[]): string[][] | null {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const starts = lines.flatMap((line, index) => (line.trim() === SECTION ? [index] : []));
  if (starts.length !== 1) {
    errors.push(`seen red: the body must have exactly one '${SECTION}' section`);
    return null;
  }
  const section: string[] = [];
  for (const line of lines.slice((starts[0] as number) + 1)) {
    if (line.startsWith("## ")) break;
    if (line.trim() !== "") section.push(line.trim());
  }
  const table = section.flatMap((line) => {
    const row = cells(line);
    return row === null ? [] : [row];
  });
  const [head] = table;
  if (head === undefined) {
    errors.push("seen red: the section has no table");
    return null;
  }
  if (head.join("|") !== HEADER.join("|"))
    errors.push(`seen red: the header must be ${HEADER.join(" | ")}, found ${head.join(" | ")}`);
  const data = table.filter((row) => !row.every((cell) => /^[-:]+$/.test(cell))).slice(1);
  if (data.length === 0) errors.push("seen red: the table has no row");
  return data;
}

function main(): number {
  const errors: string[] = [];
  const data = rows(env.PR_BODY ?? "", errors);
  let cited = 0;
  for (const [index, row] of (data ?? []).entries()) {
    const where = `seen red: row ${index + 1}`;
    if (row.length !== HEADER.length) {
      errors.push(`${where}: ${row.length} cells, expected ${HEADER.length}`);
      continue;
    }
    const [line, test, red] = row as [string, string, string];
    if (line === "" || test === "" || red === "")
      errors.push(`${where}: a cell is empty (line, test and red result are all required)`);
    for (const match of line.matchAll(CITED)) {
      cited += 1;
      const path = (match.groups?.path ?? "").replace(/^["'(]+/, "");
      const number = Number(match.groups?.line ?? 0);
      const name = `${path}:${number}`;
      const file = join(root, path);
      if (!existsSync(file) || !statSync(file).isFile()) {
        errors.push(`${where}: ${name} is not a file of the head`);
        continue;
      }
      if (number < 1) {
        errors.push(`${where}: ${name} is not a line number`);
        continue;
      }
      const text = readFileSync(file, "utf8");
      const total = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
      if (number > total)
        errors.push(`${where}: ${name} is past the end of the file, which has ${total} lines`);
    }
  }
  for (const error of errors) console.log(error);
  console.log(
    `seen red: ${(data ?? []).length} rows, ${cited} cited lines, ${errors.length} errors`,
  );
  return errors.length > 0 ? 1 : 0;
}

exit(main());
