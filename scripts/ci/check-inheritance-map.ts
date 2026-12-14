/**
 * The inheritance-map gate (ADR 0001, rule A20).
 *
 * Every row of every table under "## The map" is validated; a row that does not parse is an error, never skipped.
 * Fails when a row is malformed, when a source appears twice in a section, when a port or rewrite row has no phase or
 * an external destination, or when a package or app directory exists without a port, rewrite or New packages row
 * naming it as its destination.
 *
 * Usage: bun scripts/ci/check-inheritance-map.ts [repository root]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { argv, exit } from "node:process";

const root = argv[2] ?? ".";
const adr = join(root, "docs/adr/0001-restart-and-inheritance-map.md");
const INTERNAL = new Set([
  "kernel",
  "orchestrator",
  "platform",
  "contract",
  "testing",
  "apps/patrol",
  "apps/shell",
  "content/personas",
  "content/rubrics",
]);
/** Repository files outside the packages: documentation, workflows and templates, and root files. */
const REPOSITORY = new Set(["docs", ".github", "root"]);
const EXTENSIONS = new Set(["omni", "tracepatrol", "contextpatrol"]);
const HEADER = ["source", "decision", "destination", "phase", "note"];
const SOURCE = /^`(?<path>[^`:\s]+):(?<start>\d+)-(?<end>\d+)`$/;
const PHASES = /^F\d(, F\d)*$/;

/** The cells of a Markdown table row, or null when the line is not a well-formed row. */
function cells(line: string): string[] | null {
  if (!line.startsWith("|") || !line.endsWith("|")) return null;
  return line
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
}

type Checked = { path: string; decision: string; dest: string };

function checkRow(where: string, row: string[], errors: string[]): Checked | null {
  if (row.length !== HEADER.length) {
    errors.push(`${where}: ${row.length} cells, expected ${HEADER.length}`);
    return null;
  }
  const [source, decision, dest, phase, note] = row as [string, string, string, string, string];
  const match = SOURCE.exec(source);
  if (match?.groups === undefined) {
    errors.push(`${where}: source must be \`path:start-end\` in backticks`);
    return null;
  }
  const start = Number(match.groups.start);
  const end = Number(match.groups.end);
  if (start < 1 || end < start) errors.push(`${where}: bad line range`);
  if (note === "") errors.push(`${where}: empty note`);
  if (decision === "port" || decision === "rewrite") {
    if (!INTERNAL.has(dest) && !REPOSITORY.has(dest))
      errors.push(`${where}: ${decision} to '${dest}', which is not a package of this repository`);
    if (!PHASES.test(phase))
      errors.push(`${where}: ${decision} needs a phase F<n>[, F<n>], found '${phase}'`);
  } else if (decision === "do not bring") {
    if (!EXTENSIONS.has(dest) && dest !== "-")
      errors.push(`${where}: 'do not bring' names '${dest}'; use an extension or -`);
    if (phase !== "-" && !PHASES.test(phase))
      errors.push(`${where}: phase '${phase}' is not F<n>[, F<n>] or -`);
  } else {
    errors.push(`${where}: decision '${decision}' is not port, rewrite or do not bring`);
  }
  return { path: match.groups.path as string, decision, dest };
}

function main(): number {
  if (!existsSync(adr)) {
    console.log(`inheritance map: ${adr} is missing`);
    return 1;
  }
  const errors: string[] = [];
  const destinations = new Set<string>();
  const lines = readFileSync(adr, "utf8").split(/\r?\n/);
  const seen = new Set<string>();
  let rows = 0;
  let part = "";
  let section = "";
  let expectHeader = false;
  lines.forEach((line, index) => {
    const where = `line ${index + 1}`;
    if (line.startsWith("## ")) {
      part = line.slice(3).trim();
      section = "";
      return;
    }
    if (line.startsWith("### ")) {
      section = line.slice(4).trim();
      expectHeader = part === "The map";
      return;
    }
    const row = cells(line);
    if (part === "New packages" && row !== null && row[0] !== "package" && row[0] !== "---") {
      const name = row[0] as string;
      if (!INTERNAL.has(name))
        errors.push(`${where}: New packages names '${name}', not a known package`);
      destinations.add(name);
    }
    if (part !== "The map" || section === "") return;
    if (line.trim() === "" || !line.trimStart().startsWith("|")) return;
    if (row === null) {
      errors.push(`${where}: a table line that is not a row`);
      return;
    }
    if (expectHeader) {
      if (row.join("|") !== HEADER.join("|"))
        errors.push(`${where}: the table header must be ${HEADER.join(" | ")}`);
      expectHeader = false;
      return;
    }
    if (row.every((cell) => cell !== "" && /^[-:]+$/.test(cell))) return;
    rows += 1;
    const checked = checkRow(where, row, errors);
    if (checked === null) return;
    const key = `${section}\u0000${checked.path}`;
    if (seen.has(key)) errors.push(`${where}: ${checked.path} appears twice in '${section}'`);
    seen.add(key);
    if (checked.decision === "port" || checked.decision === "rewrite")
      destinations.add(checked.dest);
  });
  if (rows === 0) errors.push("the map has no rows");
  const present = new Set<string>();
  for (const [parent, prefix] of [
    ["packages", ""],
    ["apps", "apps/"],
    ["content", "content/"],
  ] as const) {
    const directory = join(root, parent);
    if (!existsSync(directory) || !statSync(directory).isDirectory()) continue;
    for (const child of readdirSync(directory, { withFileTypes: true }))
      if (child.isDirectory()) present.add(prefix + child.name);
  }
  for (const pkg of [...present].sort())
    if (!destinations.has(pkg))
      errors.push(`${pkg} exists but no port, rewrite or New packages row names it (ADR 0001)`);
  for (const error of errors) console.log(`inheritance map: ${error}`);
  console.log(
    `inheritance map: ${rows} rows, ${present.size} package directories, ${errors.length} errors`,
  );
  return errors.length > 0 ? 1 : 0;
}

exit(main());
