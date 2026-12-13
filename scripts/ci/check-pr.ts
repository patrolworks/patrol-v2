/**
 * The pull request names its head and follows the title convention (T13).
 *
 * The "## Evidence" section must hold exactly one "- Head: <40 hex>" line, equal to the event's head SHA. A short SHA,
 * a second Head line, or a SHA elsewhere in free text does not count. Reads PR_TITLE, PR_BODY and PR_HEAD_SHA from the
 * environment.
 *
 * Usage: bun scripts/ci/check-pr.ts
 */
import { env, exit } from "node:process";

const TYPES = "feat|fix|docs|test|refactor|perf|build|ci|chore";
const TITLE = new RegExp(`^(${TYPES})(\\([a-z0-9][a-z0-9-]*\\))?!?: \\S.*$`);
const HEAD_LINE = /^- Head:(?<value>.*)$/;
const SHA = /^[0-9a-f]{40}$/;

function evidenceSection(body: string): string[] | null {
  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const starts = lines.flatMap((line, index) => (line.trim() === "## Evidence" ? [index] : []));
  if (starts.length !== 1) return null;
  const section: string[] = [];
  for (const line of lines.slice((starts[0] as number) + 1)) {
    if (line.startsWith("## ")) break;
    section.push(line);
  }
  return section;
}

function main(): number {
  const title = env.PR_TITLE ?? "";
  const body = env.PR_BODY ?? "";
  const head = env.PR_HEAD_SHA ?? "";
  const errors: string[] = [];
  if (!TITLE.test(title))
    errors.push(
      `the title does not follow 'type(scope): summary' with type one of ${TYPES.replaceAll("|", ", ")}`,
    );
  if (!SHA.test(head)) errors.push("the event carries no 40-character head SHA");
  const section = evidenceSection(body);
  if (section === null) {
    errors.push("the body must have exactly one '## Evidence' section");
  } else {
    const heads = section.flatMap((line) => {
      const value = HEAD_LINE.exec(line)?.groups?.value;
      return value === undefined ? [] : [value.trim()];
    });
    const [only] = heads;
    if (heads.length !== 1 || only === undefined) {
      errors.push(
        `the Evidence section must have exactly one '- Head:' line, found ${heads.length}`,
      );
    } else if (!SHA.test(only)) {
      errors.push("the Head field must be the full 40-character SHA");
    } else if (SHA.test(head) && only !== head) {
      errors.push(
        `the Head field names ${only.slice(0, 12)}, but the head is ${head.slice(0, 12)}; update it after each push`,
      );
    }
  }
  for (const error of errors) console.log(`pull request: ${error}`);
  console.log(`pull request: ${errors.length} errors`);
  return errors.length > 0 ? 1 : 0;
}

exit(main());
