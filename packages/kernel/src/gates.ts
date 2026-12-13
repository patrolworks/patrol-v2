/** The F1 gates the bridge runs itself: the spec and plan gates with fixed limits (the rubric floors are F3). */

export type GateId =
  | "required_sections"
  | "requirement_ids"
  | "max_size"
  | "requirements_covered"
  | "tasks_have_tests";

export type GateResult = { id: GateId; passed: boolean; detail: string };

export type GatePolicy = {
  required_sections: readonly string[];
  max_spec_bytes: number;
  max_plan_bytes: number;
};

const REQUIREMENT = /^\s*(?:[-*]\s+)?(?:\*\*)?(R\d+)(?:\*\*)?\s*[:.)]/gm;
const REFERENCE = /\bR\d+\b/g;
const HEADING = /^#{1,3}\s+(.+?)\s*$/gm;
const TASK = /^###\s+Task\b.*$/gim;
const HEADING_MARK = /^#{1,3}\s+/gm;

const capture = (match: RegExpMatchArray, index: number): string => {
  const value = match.at(index);
  if (value === undefined) throw new Error(`missing regex capture ${index}`);
  return value;
};

const gate = (id: GateId, passed: boolean, detail = ""): GateResult => ({ id, passed, detail });

export function requirementIds(spec: string): string[] {
  return [...new Set([...spec.matchAll(REQUIREMENT)].map((match) => capture(match, 1)))].sort(
    (a, b) => Number(a.slice(1)) - Number(b.slice(1)),
  );
}

function sections(text: string, wanted: readonly string[]): GateResult {
  const have = new Set([...text.matchAll(HEADING)].map((match) => capture(match, 1).toLowerCase()));
  const missing = wanted.filter((section) => !have.has(section.toLowerCase()));
  return gate(
    "required_sections",
    missing.length === 0,
    missing.length > 0 ? `missing: ${missing.join(", ")}` : "",
  );
}

function size(text: string, max: number): GateResult {
  const bytes = new TextEncoder().encode(text).length;
  const ok = bytes <= max;
  return gate("max_size", ok, ok ? "" : `${bytes} bytes > ${max}`);
}

function taskSections(plan: string): { title: string; body: string }[] {
  const tasks: { title: string; body: string }[] = [];
  for (const match of plan.matchAll(TASK)) {
    const start = match.index ?? 0;
    const lineEnd = plan.indexOf("\n", start);
    const bodyStart = lineEnd === -1 ? plan.length : lineEnd + 1;
    const heading = new RegExp(HEADING_MARK.source, HEADING_MARK.flags);
    heading.lastIndex = bodyStart;
    const following = heading.exec(plan);
    tasks.push({
      title: match[0].replace(/^[# ]+/, ""),
      body: plan.slice(bodyStart, following?.index ?? plan.length),
    });
  }
  return tasks;
}

/** The spec gate: the required sections, at least one `R1:`, and the fixed size. */
export function specGates(spec: string, policy: GatePolicy): GateResult[] {
  const ids = requirementIds(spec);
  return [
    sections(spec, policy.required_sections),
    gate(
      "requirement_ids",
      ids.length > 0,
      ids.length > 0 ? "" : "no requirement written as `R1: ...`",
    ),
    size(spec, policy.max_spec_bytes),
  ];
}

/** The plan gate: every requirement covered, every `### Task` names a test, and the fixed size. */
export function planGates(plan: string, spec: string, policy: GatePolicy): GateResult[] {
  const mentioned = new Set([...plan.matchAll(REFERENCE)].map((match) => capture(match, 0)));
  const missing = requirementIds(spec).filter((id) => !mentioned.has(id));
  const tasks = taskSections(plan);
  const untested = tasks
    .filter(({ body }) => body.trim() === "" || !/\btest(s|ed)?\b/i.test(body))
    .map(({ title }) => title);
  const taskDetail =
    tasks.length === 0
      ? "no `### Task` sections"
      : untested.length > 0
        ? `without a test: ${untested.slice(0, 5).join(", ")}`
        : "";
  return [
    gate(
      "requirements_covered",
      missing.length === 0,
      missing.length > 0 ? `not covered: ${missing.join(", ")}` : "",
    ),
    gate("tasks_have_tests", tasks.length > 0 && untested.length === 0, taskDetail),
    size(plan, policy.max_plan_bytes),
  ];
}
