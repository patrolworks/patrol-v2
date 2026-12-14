/**
 * The reviewer's output contract, checked as text (frente 3 of the offline A5 increment, extended by A5 shape).
 *
 * The A5 round lost two calls to `parseResult`: a `scoreResult` the kernel could not parse. The cause was the prompt, not
 * the instrument, so the contract is now **the same block in both arms** — the baseline and the candidate read the same
 * six rules — and the preflight refuses to spend a call when either arm lacks one of them. Symmetry is the point: a
 * block in one arm only would be a difference between the arms that is not a lesson. The same gate refuses a result
 * shape that exemplifies `location: null`, a result example that shows a literal candidate slot, and a six-rule block
 * that diverges between the arms.
 */
import { SLOTS } from "@patrolworks/kernel";

export const CONTRACT_RULES = [
  /copied from `\.patrol\/task\.json`/,
  /`rubric_sha256` is the `sha256` field of `\.patrol\/rubric\.json`/,
  /exactly the rubric's category ids/,
  /scored \*\*2 or less\*\* has a finding in that same category/,
  /`observed_head_sha` is the 40-hex output of `git rev-parse HEAD`/,
  /`\.patrol\/result\.json` is written before the process ends/,
] as const;

export const CONTRACT_HEADING = "## Final validation before you end";

const CANDIDATE_FIELD = /"candidate"\s*:\s*"([^"]*)"/g;
const LOCATION_NULL = /\blocation\b["']?\s*:\s*null\b/;
const LITERAL_SLOTS = new Set<string>(SLOTS);

/** The rules an arm's persona text is missing; empty means the arm carries the whole contract. */
export function missingContractRules(text: string): string[] {
  return CONTRACT_RULES.flatMap((rule, index) => (rule.test(text) ? [] : [`rule ${index + 1}`]));
}

/** The six-rule block, from its heading to the end of the arm text; null when the heading is absent. */
export function contractBlock(text: string): string | null {
  const start = text.indexOf(CONTRACT_HEADING);
  return start === -1 ? null : text.slice(start);
}

/** Candidate values the result example shows, in order. */
export function exampleCandidates(text: string): string[] {
  return [...text.matchAll(CANDIDATE_FIELD)].map((match) => match[1] ?? "");
}

/** Refusal for an example that carries a literal slot (or no candidate at all), or null when it is neutral. */
export function exampleRefusal(label: string, text: string): string | null {
  const values = exampleCandidates(text);
  if (values.length === 0) return `arm ${label} has no candidate in its result example`;
  for (const value of values) {
    if (LITERAL_SLOTS.has(value))
      return `arm ${label} shows the literal slot ${JSON.stringify(value)} as candidate in its result example; use a neutral placeholder`;
  }
  return null;
}

/** Refusal for an arm missing the contract or showing a literal slot in its example, or null when it is valid. */
export function contractRefusal(label: string, text: string): string | null {
  const missing = missingContractRules(text);
  if (missing.length > 0)
    return `arm ${label} is missing the output contract: ${missing.join(", ")}`;
  return exampleRefusal(label, text);
}

/** Refusal when the arms' six-rule blocks differ byte for byte, or null when they are identical. */
export function blockDivergenceRefusal(
  arms: readonly { label: string; text: string }[],
): string | null {
  const first = arms[0];
  if (first === undefined) return null;
  const baseline = contractBlock(first.text);
  if (baseline === null) return `arm ${first.label} is missing the final validation block`;
  for (const arm of arms.slice(1)) {
    const block = contractBlock(arm.text);
    if (block === null) return `arm ${arm.label} is missing the final validation block`;
    if (block !== baseline)
      return `arms ${first.label} and ${arm.label} do not share the same six-rule block`;
  }
  return null;
}

/** Refusal when the arms' result examples do not carry the same candidate placeholder, or null when they do. */
export function placeholderRefusal(
  arms: readonly { label: string; text: string }[],
): string | null {
  const first = arms[0];
  if (first === undefined) return null;
  const expected = exampleCandidates(first.text);
  for (const arm of arms.slice(1)) {
    const values = exampleCandidates(arm.text);
    if (values.length !== expected.length || values.some((value, i) => value !== expected[i]))
      return `arms ${first.label} and ${arm.label} do not share the same candidate placeholder in their result examples`;
  }
  return null;
}

/** Refusal when the review result shape exemplifies location null or omits path:line, or null when it is valid. */
export function resultShapeRefusal(shape: string): string | null {
  if (LOCATION_NULL.test(shape))
    return "the review result shape exemplifies location null; a finding location must be path:line";
  if (!/path:line/.test(shape))
    return "the review result shape does not show a finding location path:line";
  return null;
}
