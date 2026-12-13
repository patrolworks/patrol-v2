/**
 * Relative links in Markdown resolve to an existing file, and an anchor to a heading in it.
 *
 * External links are not fetched: the check is offline and deterministic. A run that found no Markdown file fails.
 *
 * Usage: bun scripts/ci/check-links.ts [repository root]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { argv, exit } from "node:process";

const root = resolve(argv[2] ?? ".");
const LINK = /(?<!!)\[[^\]]*\]\(([^)\s]+)\)/g;
const FENCE = /^(```|~~~)/;

/** GitHub's heading anchor: lower case, markup removed, punctuation dropped, spaces to hyphens. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[`*_]/g, "")
    .replace(/[^\p{L}\p{N}_\- ]/gu, "")
    .replaceAll(" ", "-");
}

function anchors(path: string): Set<string> {
  const found = new Set<string>();
  const counts = new Map<string, number>();
  let fenced = false;
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (FENCE.test(line)) fenced = !fenced;
    if (!fenced && line.startsWith("#")) {
      const base = slug(line.replace(/^#+/, ""));
      const n = counts.get(base) ?? 0;
      counts.set(base, n + 1);
      found.add(n === 0 ? base : `${base}-${n}`);
    }
  }
  return found;
}

function markdownFiles(directory: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...markdownFiles(path));
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(path);
  }
  return out;
}

function main(): number {
  const errors: string[] = [];
  const files = markdownFiles(root);
  for (const path of files) {
    let fenced = false;
    readFileSync(path, "utf8")
      .split(/\r?\n/)
      .forEach((line, index) => {
        if (FENCE.test(line)) fenced = !fenced;
        if (fenced) return;
        for (const match of line.replace(/`[^`]*`/g, "").matchAll(LINK)) {
          const target = match[1] as string;
          if (/^[a-z]+:/.test(target)) continue;
          const hash = target.indexOf("#");
          const filePart = hash === -1 ? target : target.slice(0, hash);
          const anchor = hash === -1 ? "" : target.slice(hash + 1);
          const dest = filePart === "" ? path : resolve(dirname(path), filePart);
          const where = `${relative(root, path)}:${index + 1}`;
          if (!existsSync(dest)) errors.push(`${where}: ${target} does not exist`);
          else if (
            anchor !== "" &&
            statSync(dest).isFile() &&
            extname(dest) === ".md" &&
            !anchors(dest).has(anchor)
          )
            errors.push(`${where}: #${anchor} is not a heading in ${relative(root, dest)}`);
        }
      });
  }
  for (const error of errors) console.log(`links: ${error}`);
  console.log(`links: ${files.length} files, ${errors.length} broken links`);
  if (files.length === 0) {
    console.log("links: no Markdown file was read; the check proves nothing");
    return 1;
  }
  return errors.length > 0 ? 1 : 0;
}

exit(main());
