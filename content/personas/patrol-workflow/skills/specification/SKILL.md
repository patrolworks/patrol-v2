---

name: specification
description: Use when writing a verifiable specification from an issue.
---

# Specification

Write `spec.md` with the analyst's seven sections (Problem, Contract impact, Requirements, Demo, Prerequisites,
Budget and cap, Out of scope), one line per requirement numbered `R1:`, and the kernel gate in mind: `## Problem`,
`## Requirements` and at least one `R1:` are the headings the gate reads.

## The rules and the failures they would have prevented

### S1. A check without a negative proof is not a check

- #38: `doctor` wrote `runtime: yes` as a literal, so it said `yes` with the `DisabledRuntime` that the same pull
  request introduced. A line "the disabled runtime reports `no runtime: disabled`" would have made it red.
- A requirement that can only pass is not a requirement.

### S2. Name the near-miss, not only the empty input

- #38: `trust` answered `yes` as soon as any record existed. "No file -> no" passes with that bug; "a record for
  **another** repository -> no" is the line that catches it.
- Next to the absent input, name the plausible wrong input.

### S3. Every entry point that reaches the semantics

- #63: `--revoke` on an invalid trust file gave a typed refusal, but **granting** on the same file threw a raw
  exception, because the spec stated the semantics for one direction only.
- Write the requirement per command, grant and revoke, not per type.

### S4. Cite the schema, not a description of it

- #70: the prompt listed field *names*, a real model wrote `outputs: [{path}]` and `scope` as an object, and the
  kernel refused it; the fix then wrote `categories` as an array while `packages/kernel/src/contracts.ts` defines a
  record.
- A contract-impact line points at the source, `path:line`.

### S5. The demo runs from the user-facing entry

- #71 added `rules.maxRepairs` to the kernel and the loop, and `apps/patrol/src/cli.ts` only types it, so no user
  config reached it. The demo "set `maxRepairs: 0` in the config -> no repair turn" would have failed.
- A unit-test command is not a demo.

### S6. The prerequisites name the runtime the proof needs

- #70: the stage prompt was "fixed" and proven against a stub; the real model still refused at the first stage, and
  the phase ended on the stub instrument with a recorded deviation.
- If the proof needs a real turn, say so at the brief.

## Before you answer

- Every requirement has an expected result and a negative proof, with the exact refusal.
- The contract impact cites `path:line`, or says `none` with the reason.
- The demo is a user-facing command with an observable result.
- The out-of-scope list is the diff's boundary.
