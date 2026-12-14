---

name: planning
description: Use when writing an implementation plan from an approved specification.
---

# Planning

Write `plan.md` with the architect's six sections (Seams, Flow, Tasks, Failure modes, Runtime/env/deadline, Risks and
the cut line), one `### Task N: <name>` per task with the `R` ids it covers and the test that proves it, and a result
`scope` that names the seam paths, never `.` or `**`.

## The rules and the failures they would have prevented

### P1. Reuse is a seam

- #63 defined `RUN_GIT_ENV` with `HOME: repo` in `run/prechecks.ts` beside the platform's one git environment, and
  brought back the shape #38 removed.
- A seam line "git spawns use `checkoutGitEnv` (`platform/src/...:N`)" would have stopped it before the code.

### P2. Every error path is terminal or retryable, and says which

- #71 repaired on *any* read error, so a lost round lease still spawned `#repair-1` after ownership was gone.
- A failure-mode row "lease lost -> terminal, no further turn" makes the guard part of the plan, not a review finding.

### P3. Order the irreversible step after the right is proven

- #67 deleted the worktree, home and record in `recover()` and only then needed the round lease in `finish()`; with an
  expired lease it destroyed the sandbox and threw.
- The flow shows "claim the lease -> prove the identity -> signal or delete".

### P4. Name the runtime for every timing assumption

- #67's test spawned `sh -c true`; on Linux it exited before the probe read, and CI went red, while macOS passed.
- #64: a 15 s guard was cleared only by the port announcement, so a child that exited left it armed for a later test.
- Name the owner and the clear of each timer on `close` and `error`, on both platforms.

### P5. One source for a shape used in two places

- #70 wrote the result shape by hand in the prompt, and it drifted from the kernel schema twice; #71 fixed it with
  `resultShape()`.
- The seam says "derive from the schema, or test against it".

### P6. Each test names its red

- #38's tri-state test lost its `yes config` assertion when the exit code changed, and nothing went red.
- A test line names the code that, when restored, turns it red; the Seen red table is the plan's output.

## Before you answer

- Every seam and reused definition cites `path:line`.
- Every spawn, timer and lease has an owner and a clear.
- Every failure mode has a class and a test; every test names its red.
- The cut line is explicit.
