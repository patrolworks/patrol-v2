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
- The report names both arm digests, every case outcome, the threshold and the verdict. It holds no machine path and
  no secret.

## The registered threshold (before the calls)

`test/support/ab/runner.ts` (`THRESHOLD`): B pre-empts at least **2 more held-out cases** than A, each caught in
**2 of 3 runs**, with **no more false positives** than A, inside the **token cap** and the decided calls. Anything else
is `not-promote`; an invalid arm (a leak, a malformed `scoreResult`) is `invalid` and decides nothing.

## What to do with the report

- `promote`: the bundle is the reviewer for A5; record the report and the two digests with the line.
- `not-promote` or `invalid`: the A5 line stays red; the reason names the failed condition. A borderline verdict may
  complete the run with the learned five for a memory read; it never re-runs the same cells to look for a better draw.
