# The A5 A/B run

The reviewer A/B decides whether the persona bundle is promoted. It compares two reviewer personas on the ten
pre-registered cases (the five learned, the four held out, one clean control), three runs per cell: sixty calls.

## Prerequisites

- A Claude binary and a token file the operator owns: `PATROL_CLAUDE_BIN` (absolute, executable) and
  `PATROL_CLAUDE_TOKEN_FILE` (regular file, `0600`, non-empty). The script refuses, and makes no call, when either is
  absent or the token file is not private.
- The network, the operator's quota, and a scratch home the script creates and removes.

## The command

```sh
PATROL_CLAUDE_BIN=/absolute/claude PATROL_CLAUDE_TOKEN_FILE=/absolute/token \
  bun scripts/ab-report.ts --out a5-report.json
```

- Arm A is the frozen baseline (`test/support/ab/arms/a.md`, the reviewer before the lessons); arm B is
  `content/personas/reviewer`.
- Each case is a one-commit repository; each call is one sandbox with `.patrol/task.json`, the inputs and the whole
  rubric, as the loop stages them. The turn's answer is `.patrol/result.json`; the token usage is read from the CLI's
  JSON line in the turn log.
- The report names both arm digests, every case outcome, the threshold and the verdict. It holds no machine path and
  no secret.

## The registered threshold (before the calls)

`test/support/ab/runner.ts` (`THRESHOLD`): B pre-empts at least **2 more held-out cases** than A, each caught in
**2 of 3 runs**, with **no more false positives** than A, inside the **token cap** and the sixty calls. Anything else
is `not-promote`; an invalid arm (a leak, a malformed `scoreResult`) is `invalid` and decides nothing.

## What to do with the report

- `promote`: the bundle is the reviewer for A5; record the report and the two digests with the line.
- `not-promote` or `invalid`: the A5 line stays red; the reason names the failed condition, and a new round starts from
  the case that failed, never from a re-run of the same calls.
