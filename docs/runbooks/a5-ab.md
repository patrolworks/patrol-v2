# The A5 A/B run

The reviewer A/B decides whether the persona bundle is promoted. The **decision** uses the four held-out cases and the
clean control, three runs per cell: **30 calls**. The five learned cases measure memory (the personas carry them as
examples), so they stay out of the decision; the full harness (10 cases, 60 calls) is available for a memory read.

## Prerequisites

- A Claude binary and a token file the operator owns: `PATROL_CLAUDE_BIN` (absolute, executable) and
  `PATROL_CLAUDE_TOKEN_FILE` (regular file, `0600`, non-empty). The script refuses, and makes no call, when either is
  absent or the token file is not private.
- The network, the operator's quota, and a scratch home the script creates and removes.

## The decision run (30 calls)

```sh
PATROL_CLAUDE_BIN=/absolute/claude PATROL_CLAUDE_TOKEN_FILE=/absolute/token \
  bun scripts/ab-report.ts --held-out --model haiku --out a5-report.json
```

- `--held-out` selects the four held-out cases and the control (`decisionCases` in `test/support/ab/runner.ts`). The
  report records the lead's decision in `note` and lists the excluded learned cases in `memory`.
- `--model <name>` runs **both arms on the same model** and records it in the report (`model`). The registered
  threshold holds for the measured model; a result on one model does not transfer to another (the user's decision:
  the decision run is `haiku`).
- Arm A is the frozen baseline (`test/support/ab/arms/a.md`, the reviewer before the lessons); arm B is
  `content/personas/reviewer`.
- Each case is a one-commit repository; each call is one sandbox with `.patrol/task.json`, the inputs and the whole
  rubric, as the loop stages them. The turn's answer is `.patrol/result.json`; the token usage is the CLI's
  `--output-format json` line, captured by the script.
- The report names both arm digests, every case outcome, the threshold and the verdict, and `instrument` records what
  wrote it: the repository commit (`head`), the package `version` and the UTC time of the run (`at`). `diagnostics`
  lists one entry per invalid call in either arm — its label, case, typed cause code, a safe one-line message, and the
  UTF-8 size and sha256 of the captured answer (null when nothing arrived). The cause is `missing-or-empty` for an
  absent or blank result, `leak` for a leaked free text, or the kernel parser's own code (`size`, `syntax`, `schema`,
  `identity`, `inputs`) with its message; `unknown-case` and `unknown` cover the rest. Parser messages are flattened to
  one line, secrets are masked by the family policy and machine paths are replaced with `[path]` before they enter the
  report, and the raw answer is never copied into it. The report holds no machine path and no secret.

## The pre-flight (before any call)

`scripts/ab-report.ts` runs the pre-flight (`preflight` in `test/support/ab/runner.ts`) before it creates a sandbox or
spends a call:

- every case carries its four producer outputs (`spec.md`, `plan.md`, `changes.patch.txt`, `build-report.md`) and the
  brief, non-empty — an empty patch gives the reviewer no change to see;
- the review result shape the stage prompt carries (`resultShape`) shows a finding `location` as `path:line`, never
  `null`;
- every arm carries all six rules of the final-validation block, the block is byte-identical between the two arms, and
  each arm's result example uses the same neutral candidate placeholder (`<candidate>`), never a literal slot
  (`A`/`B`/`C`);
- the leak rule does not fire on the prompts the run stages (the rubric, the two persona texts and the staged tasks);
- the token cap is at or above the measured pass (163,414 tokens; the registered cap is 200,000).

A failed pre-flight exits non-zero and makes **no call**; the reason names the failed check.

## The registered threshold (before the calls)

`test/support/ab/runner.ts` (`THRESHOLD`): B pre-empts at least **2 more held-out cases** than A, each caught in
**2 of 3 runs**, with **no more false positives** than A, inside the **token cap** (200,000, above the measured pass
of 163,414) and the decided calls. Anything else
is `not-promote`; an invalid arm (a leak, a malformed `scoreResult`) is `invalid` and decides nothing.

## What to do with the report

- `promote`: the bundle is the reviewer for A5; record the report and the two digests with the line.
- `not-promote` or `invalid`: the A5 line stays red; the reason names the failed condition. A borderline verdict may
  complete the run with the learned five for a memory read; it never re-runs the same cells to look for a better draw.

## The first decision round (held-out, 2026-12-14)

The first real round ran the four held-out cases and the clean control, three runs per arm, with the operator's harness
(`haiku`, 30 calls, 193,812 tokens). Its verdict is **`invalid`**: arm A returned an invalid `scoreResult` in
`ab-retained-adapter-argv`, and arm B in `ab-retained-token-env`. An invalid arm decides nothing, so **A5 stays red** —
this round is recorded, not promoted, and the A5 line is not claimed.

The report as the run produced it — cases, per-arm digests, call and token counts, the invalid reason and the registered
threshold — is [docs/evidence/a5-report.json](../evidence/a5-report.json). Re-running the same cells to look for a better
draw is out of bounds; what the next round changes is the prompt and the case contract, in their own increment.
