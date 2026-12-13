/**
 * A Lesson the body cites must exist in docs/standards (T16, the PR #9 return).
 *
 * The "## Lesson and retrospective" section of the body is either exactly "none" or one or more "- Lesson:" / "- Seen
 * again:" lines. Each line carries its citation as a backticked text, which must appear verbatim inside the Lessons
 * section of a file under docs/standards/, or as a path#anchor, whose heading must exist under that section. A claim
 * with no citation, a citation that only exists outside the Lessons section, and a body with no section all fail.
 *
 * Reads PR_BODY from the environment.
 *
 * Usage: bun scripts/ci/check-lesson.ts [repository root]
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { argv, env, exit } from "node:process";

const root = resolve(argv[2] ?? ".");
const STANDARDS = join(root, "docs/standards");
const SECTION = "## Lesson and retrospective";
const CLAIM = /^-\s+(Lesson|Seen again):(?<value>.*)$/;
const BACKTICK = /`(?<text>[^`]+)`/g;
const NONE = /^none\.?$/i;

/** GitHub's heading anchor, the same rule check-links.ts uses. */
function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[`*_]/g, "")
    .replace(/[^\p{L}\p{N}_\- ]/gu, "")
    .replaceAll(" ", "-");
}

type Lessons = { text: string; anchors: Map<string, Set<string>> };

/**
 * The text and the heading anchors of every "## Lessons" section under docs/standards/, the anchors per file: an
 * anchor exists in the file that was cited, not in any file.
 */
function lessons(): Lessons {
  const text: string[] = [];
  const anchors = new Map<string, Set<string>>();
  if (!existsSync(STANDARDS) || !statSync(STANDARDS).isDirectory())
    throw new Error(`${relative(root, STANDARDS)} is not a directory`);
  for (const name of readdirSync(STANDARDS).sort()) {
    if (!name.endsWith(".md")) continue;
    let inside = false;
    let fenced = false;
    const lines: string[] = [];
    const found = new Set<string>();
    for (const line of readFileSync(join(STANDARDS, name), "utf8").split(/\r?\n/)) {
      if (/^(```|~~~)/.test(line)) fenced = !fenced;
      if (!fenced && line.startsWith("## ")) {
        inside = line.slice(3).trim() === "Lessons";
        if (inside) found.add("lessons");
        continue;
      }
      if (!inside) continue;
      lines.push(line);
      if (fenced || !line.startsWith("#")) continue;
      found.add(slug(line.replace(/^#+/, "").trim()));
    }
    if (lines.length === 0) continue;
    anchors.set(join("docs/standards", name), found);
    text.push(lines.join("\n"));
  }
  return { text: text.join("\n"), anchors };
}

/**
 * The lines of the body's Lesson section, or null when the body has no such section or more than one. HTML comments
 * are dropped first: the template's own commented guidance sits above the word `none`.
 */
function section(body: string): string[] | null {
  const uncommented = body.replace(/\r\n/g, "\n").replace(/<!--[\s\S]*?-->/g, "");
  const lines = uncommented.split("\n");
  const starts = lines.flatMap((line, index) => (line.trim().startsWith(SECTION) ? [index] : []));
  if (starts.length !== 1) return null;
  const found: string[] = [];
  for (const line of lines.slice((starts[0] as number) + 1)) {
    if (line.startsWith("## ")) break;
    if (line.trim() !== "") found.push(line.trim());
  }
  return found;
}

/** The citations of one claim line, or one error. */
function citations(where: string, value: string, errors: string[]): string[] {
  const trimmed = value.trim();
  if (trimmed === "") {
    errors.push(`${where}: the claim has no citation`);
    return [];
  }
  const found = [...trimmed.matchAll(BACKTICK)].map((match) => match.groups?.text as string);
  if (found.length === 0) {
    errors.push(
      `${where}: the citation must be a backticked text or a path#anchor, found '${trimmed}'`,
    );
    return [];
  }
  return found;
}

function main(): number {
  const body = env.PR_BODY ?? "";
  const errors: string[] = [];
  const lines = section(body);
  if (lines === null) {
    console.log(`lesson: the body must have exactly one '${SECTION}' section`);
    return 1;
  }
  if (lines.length === 0) {
    console.log(
      "lesson: the Lesson section is empty; write the Lesson, the Seen again line, or 'none'",
    );
    return 1;
  }
  if (lines.length === 1 && NONE.test(lines[0] as string)) {
    console.log("lesson: the body claims no Lesson; 0 errors");
    return 0;
  }
  const corpus = lessons();
  let claims = 0;
  for (const [index, line] of lines.entries()) {
    const where = `lesson: the Lesson section, line ${index + 1}`;
    const match = CLAIM.exec(line);
    if (match?.groups === undefined) {
      errors.push(
        `${where}: '${line}' is not '- Lesson:' or '- Seen again:', and the section is not 'none'`,
      );
      continue;
    }
    claims += 1;
    const value = match.groups.value as string;
    for (const citation of citations(where, value, errors)) {
      const anchor = /^(?<path>[\w./-]+)#(?<anchor>[\w-]+)$/.exec(citation);
      if (anchor?.groups !== undefined) {
        const name = anchor.groups.path as string;
        const path = join(root, name);
        if (!existsSync(path)) {
          errors.push(`${where}: '${citation}' names ${name}, which does not exist`);
          continue;
        }
        const key = relative(root, path).replaceAll("\\", "/");
        if (!key.startsWith("docs/standards/")) {
          errors.push(`${where}: '${citation}' is outside docs/standards`);
          continue;
        }
        const anchors = corpus.anchors.get(key) ?? new Set<string>();
        if (!anchors.has(anchor.groups.anchor as string))
          errors.push(
            `${where}: the anchor #${anchor.groups.anchor} is not a heading under Lessons in ${name}`,
          );
        continue;
      }
      if (!corpus.text.includes(citation))
        errors.push(
          `${where}: the cited Lesson '${citation}' is not in the Lessons of docs/standards`,
        );
    }
  }
  if (claims === 0) errors.push("lesson: the section has no '- Lesson:' or '- Seen again:' line");
  for (const error of errors) console.log(error);
  console.log(`lesson: ${claims} claims, ${errors.length} errors`);
  return errors.length > 0 ? 1 : 0;
}

exit(main());
