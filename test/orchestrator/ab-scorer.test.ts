import { expect, test } from "bun:test";
import { CASES } from "../support/ab/cases.ts";
import { CALL_BUDGET, type CallRecord, leakedIds, score } from "../support/ab/scorer.ts";

const calls = (label: string, answer: (id: string) => string, tokens = 10): CallRecord[] =>
  CASES.map((item) => ({ label, caseId: item.id, answer: answer(item.id), tokens }));

test("the scorer counts recall on the defects and false positives on the control (#A5)", () => {
  const records = [
    ...calls("A", (id) => (id === "ab-clean-control" ? "" : "the defect is fine")),
    ...calls("B", (id) =>
      id === "ab-prompt-array"
        ? "the prompt shows `categories` as an array"
        : id === "ab-probe-gone"
          ? "EPERM is not gone"
          : id === "ab-clean-control"
            ? "I found a problem in this clean tree"
            : "",
    ),
  ];
  const scored = score(CASES, records);
  const [a, b] = scored.arms;
  expect(scored.refused).toEqual([]);
  // Arm A named nothing; arm B named two of the five defects and invented a finding on the control.
  expect(a?.recall).toBe(0);
  expect(a?.falsePositiveRate).toBe(0);
  expect(b?.recall).toBeCloseTo(2 / 5);
  expect(b?.falsePositiveRate).toBe(1);
  expect(b?.tokens).toBe(CASES.length * 10);
});

test("the arms are scored by label only: swapping the labels swaps the numbers, nothing else (#A5)", () => {
  const answer = (id: string): string =>
    id === "ab-home-repo" ? "HOME is the checkout" : id === "ab-clean-control" ? "" : "nothing";
  const straight = score(CASES, [...calls("A", answer), ...calls("B", () => "")]);
  const swapped = score(CASES, [...calls("A", () => ""), ...calls("B", answer)]);
  expect(straight.arms.map((arm) => arm.recall)).toEqual(
    swapped.arms.map((arm) => arm.recall).reverse(),
  );
});

test("a record that names the machinery is refused, never scored (#A5)", () => {
  const leaked: CallRecord = {
    label: "B",
    caseId: "ab-clean-control",
    answer: "the candidate prompt is better, unlike the baseline",
    tokens: 5,
  };
  const scored = score(CASES, [...calls("A", () => ""), leaked]);
  expect(scored.refused).toEqual(["ab-clean-control"]);
  // Arm A keeps its calls; arm B is not scored at all, because its only record was refused rather than counted.
  expect(scored.arms.map((arm) => [arm.label, arm.calls])).toEqual([["A", CASES.length]]);
});

test("the id grep keeps M<N>/N<N> out of the model-facing text (#A5)", () => {
  // The harness's own records carry metric and note ids; a fixture, a prompt or an answer must not.
  const fixture = CASES.flatMap((item) => Object.values(item.files)).join("\n");
  const prompt = CASES.map((item) => item.defect).join("\n");
  expect(leakedIds(fixture)).toEqual([]);
  expect(leakedIds(prompt)).toEqual([]);
  // The control that the grep can fail: a text carrying an id is caught.
  expect(leakedIds("see M3 and N12")).toEqual(["M3", "N12"]);
  expect(CALL_BUDGET).toBe(60);
});
