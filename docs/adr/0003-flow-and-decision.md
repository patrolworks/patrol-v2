# ADR 0003: The flow and the decision

- **Status:** accepted, 2026-12-13 (decisions D5, D8 and D13 of the architecture vote)
- **Deciders:** the maintainer; voted by claude, codex, agy and ds

## Context

The flow engine Patrol needs already worked in omni: rounds of candidates, blind review and deterministic
selection. v0 added the review discipline it lacked: approach before code, the negative proof, evidence on the exact
SHA, and a retrospective per return. This repository joins the two, and makes the second part executable by Patrol
instead of being prose.

## Decision

1. **The flow:**

   ```text
   card → brief (base SHA, scope, acceptance, rules and classes at risk) → approach (can bar) → plan
     → build: N candidates, each in its own worktree or sandbox, the same inputs
     → blind review per candidate by a harness that produced no candidate of the stage (rubric scores with evidence)
     → deterministic decision in the kernel → single pull request → CI on the SHA → human merge
     → evidence (head → squash commit on `main` → tag) → retrospective on every RETURN
   ```

2. **The decision is a pure function in the kernel.**
   - Eligibility: every check passes, there is no blocking finding, every category meets its floor, and the score
     meets the threshold.
   - The score and the tie-break are omni's, ported intact (ADR 0001, `packages/kernel/src/scoring.ts`).
   - The same scores and checks always give the same winner.
   - No eligible candidate after the attempt limit gives a **blocked card that names the reason**. There is never a
     silent fallback.
3. **The human merges, tags and publishes.** Patrol never merges.
4. **Parallelism** applies only to independent tasks, with a lease per resource (paths, repositories, ports) and one
   integrator. **An approval is invalidated when the SHA or the scope changes.**
5. **Durability:**
   - Reconcile is idempotent, and a turn resumes by its `dispatch_key`.
   - External effects go through the outbox with an operation identifier, and are reconciled before they repeat.
   - Killing the daemon mid-round is part of every phase's acceptance (T11).
6. **Evidence:**
   - Every transition records the SHA, the run, the runtime mode, the persona digest and the rubric digest.
   - The pull request body is generated from those records, and CI checks its SHA (T13).
7. **Improvement:**
   - Every gate failure, CI failure or RETURN is a `problems` record with a structured failure class and cause.
   - The second occurrence of a class is `not_delivered` and opens an improvement card.
   - A content change is a new version by digest, reviewed and promoted by an A/B comparison with a measured gain.
   - A persona never rewrites itself at runtime, and nothing in content grants a permission (A22).
8. **Phase order** (D5): a vertical slice first (F1), with the kernel grown by need. The scoring and rubric rules
   arrive intact at F3.
9. **Proof** (D8): a negative proof per fix and acceptance line is the gate (T1). The kernel mutation run is a
   nightly metric.

## Consequences

- **F1 proves the whole path thinly:** one card, one candidate, one review, one decision, a local forge and evidence.
- **The review discipline becomes data:** classes, causes, repeats and metrics are counted by Patrol from F2 on.

## Alternatives rejected

- **A kernel phase before the vertical slice (B of D5).** It delays the first proof of the whole path. v0 spent four
  tags without running an agent.
- **A mutation percentage as a phase gate (B of D8).** It is easy to game, and the per-line negative proof is what
  caught real defects.
- **Runtime self-adaptation of personas (B of D13).** It breaks the reproducibility of the digest, and it opens an
  injection path.
