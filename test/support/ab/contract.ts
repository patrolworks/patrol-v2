/**
 * The reviewer's output contract, checked as text (frente 3 of the offline A5 increment).
 *
 * The A5 round lost two calls to `parseResult`: a `scoreResult` the kernel could not parse. The cause was the prompt, not
 * the instrument, so the contract is now **the same block in both arms** — the baseline and the candidate read the same
 * six rules — and the preflight refuses to spend a call when either arm lacks one of them. Symmetry is the point: a
 * block in one arm only would be a difference between the arms that is not a lesson.
 */
export const CONTRACT_RULES = [
  /copied from `\.patrol\/task\.json`/,
  /`rubric_sha256` is the `sha256` field of `\.patrol\/rubric\.json`/,
  /exactly the rubric's category ids/,
  /scored \*\*2 or less\*\* has a finding in that same category/,
  /`observed_head_sha` is the 40-hex output of `git rev-parse HEAD`/,
  /`\.patrol\/result\.json` is written before the process ends/,
] as const;

/** The rules an arm's persona text is missing; empty means the arm carries the whole contract. */
export function missingContractRules(text: string): string[] {
  return CONTRACT_RULES.flatMap((rule, index) => (rule.test(text) ? [] : [`rule ${index + 1}`]));
}

/** The refusal reason the preflight gives for an arm that does not carry the contract, or null when it does. */
export function contractRefusal(label: string, text: string): string | null {
  const missing = missingContractRules(text);
  return missing.length === 0
    ? null
    : `arm ${label} is missing the output contract: ${missing.join(", ")}`;
}
