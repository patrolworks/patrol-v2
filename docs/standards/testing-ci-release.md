# Testing, CI and release

Rules for proving Patrol's behaviour and releasing it. Each rule has a **Rule** (what to do), a **Why** (the defect
that taught it) and a **Check** (how a reviewer confirms it). Apply them to the current [phase](../../PHASES.md).
Terms are defined in [STANDARDS.md](STANDARDS.md#terms). When a check exposes a defect, follow the
[review loop](STANDARDS.md#how-the-standards-change).

## Rules

### T1. A test has to be able to fail: the negative proof

**Rule.** Every behavioural fix and every acceptance criterion carries a negative proof: the test fails with the
property deliberately broken and passes with it restored, through the entry point that exhibited the fault.

- `prove <file:line>` is the default: it reverts the line in a disposable worktree and requires red.
- When reverting one line does not reproduce the defect, an injected failure or an equivalent contract test serves,
  and the pull request says which.
- A condition added in answer to any review, a second opinion included, is a fix and gets its own proof.
- A red result counts only with the expected diagnostic: a check that fails for another reason proves nothing.
- The nightly kernel mutation run is a quality metric, not a gate.

**Why.** A truncation test checked that the full synthetic secret was absent. A cut through the secret made that
assertion pass while a fragment remained. In v0 PR #24 two hardening changes stayed green with their lines reverted.

**Check.** The pull request has one row per fix or acceptance line: the line (or the injected failure), the test,
and the red result. The reviewer reproduces at least one per pull request.

### T2. Control the order of events

**Rule.** Use barriers for concurrency tests and an injected monotonic clock for deadlines. Use a timeout to bound
how long the test waits for a barrier.

**Why.** A supervisor's watch loop could observe its own shutdown halfway through teardown. Repeated green runs did
not force that ordering. A short wall-clock assertion also failed under runner load.

**Check.** Hold a known operation, deliver the competing signal or event, then release the operation. Assert the
stop order, the number of teardown attempts and the final state. Advance the fake clock to prove the deadline.
Real-process tests verify observable events with a bounded wait.

This fixture pauses the service stop after the first child exits.

```ts
const stopping = supervisor.stop();
await fixture.firstChildStopped;
fixture.sendSecondSignal();
fixture.releaseRemainingStops();
await stopping;
expect(fixture.teardownCalls()).toBe(1);
```

### T3. Run the same port contract against fake and real

**Rule.** Apply the common contract from [A2](architecture-and-code.md#a2-every-process-seam-is-a-port-with-a-fake)
to both adapters in the same PR. The contract covers every operation the port declares, not only the first few the
product happens to call. Supply external inputs and let the product do the work the test claims to prove.

**Why.** An archived end-to-end fixture pre-created a resource the code under test was supposed to produce, which
hid the missing producer. A fake that always reported a container running hid the stopped and absent cases.

**Check.** Import the same assertion suite into the fake and real runs. Include absence, stopped state, failure
and foreign ownership where relevant. Check that fixtures leave the expected transition for the product to perform.

### T4. Prove real process, engine and port behaviour

**Rule.** Run subprocess and engine tests on the architectures and platforms required by the phase. Bound the stop
by the stop budget in [A12](architecture-and-code.md#a12-one-teardown-synchronous-signals-a-stop-budget).

- F1 runs without Docker: the runtime and process proofs use real processes and worktrees.
- The real Docker engine job starts when the engine code lands (F2), path-filtered on engine, install and release
  changes.
- The Apple engine suite starts at F2, isolated and authorized (T12).

**Why.** ARM runner timing differed, and a process supervisor could exit while an engine-owned container still held
a port. In v0 the Apple engine defects (a data directory layout, the network bridge order) appeared only on Apple.

**Check.** With a real process, verify that owned descendants exit, the worktree is removed and a fresh listener
binds the same port. With a real engine, prove that a second install preserves state, removal releases published
ports, and a neighbouring workload survives. Use the fake clock for the TERM/KILL deadline and the real run for
observed teardown. A runner timeout is a failed proof.

### T5. Prove the output boundary

**Rule.** Exercise the production logger with a synthetic secret that crosses the truncation cut. Cover each
human-facing output path the change uses, including console, persisted logs and errors. Structured CI evidence
follows the separate schema check in [T7](#t7-record-evidence-at-the-point-of-execution).

**Why.** Redacting a truncated fragment left part of the synthetic secret visible. A logger test that supplied a
valid home missed a caller that supplied an empty one.

**Check.** Assert that the full value and the fragment are absent and that safe output remains. Use
[A7](architecture-and-code.md#a7-fail-closed-at-trust-boundaries) to determine when redaction must close the boundary.
Then assert the exact fixed diagnostic, a failure status and an empty sink.

### T6. Run the smallest diagnostic job first

**Rule.** Run the changed suite and the affected integration case first. Once the candidate is frozen, run the
gates required by the phase on their exact revisions. Keep the platform and real-installation requirements.

**Why.** Full matrices slowed feedback. In the archived release, a green run from before a dependency or fixture
changed was taken as proof of the new candidate, and partial modes were reported alongside full support.

**Check.** Record the candidate SHA, configuration and gates exercised. Distinguish failures, cancellations and
reruns. Reopen affected gates when behavior, inputs or verification change. Confirm that each claim names the
platform and mode actually exercised. Report diagnostic cases separately from required acceptance cases.

### T7. Record evidence at the point of execution

**Rule.** Record the SHA and the Bun version in the CI summary. From F1, use the versioned `evidence.json` schema for
run and attempt identifiers, job and platform, runtime mode, outcome, timings and test counts.
Write release notes from the recorded evidence.

**Why.** An archived green summary combined full cases with partial diagnostics. Publishing captured subprocess
output also created a path around redaction ([A9](architecture-and-code.md#a9-one-output-boundary-redacted-whole-before-truncation)).

**Check.** Validate the artifact against its schema. Confirm it contains the selected metadata and excludes
stdout, stderr, environment dumps and secrets. Record manual acceptance separately with the tag, platform, steps
and outcome. Real installation claims require the documented installation, doctor and login where the phase calls
for them. The summary itself is smoke-checked: `scripts/ci/summary.ts` renders it and fails the job when the Bun
version is empty, so a capture that discards the command's stdout (`bun --version >/dev/null`) can no longer print
an empty Bun field. A diagnostic goes to stderr, so the summary stays the summary: `test/ci/checks.test.ts` proves
that red, the green of a captured stdout, and that a failed summary writes nothing to stdout.

### T8. Review and promote the exact candidate

**Rule.** Each candidate has one owner. Review the approach before code and the diff before publication, following
the [review workflow](STANDARDS.md#how-the-standards-are-used). Keep commits small and runnable. Re-review a
corrected diff before approving it. A maintainer merges after approval and tags only a verified commit, with the
required evidence and authorization.

**Why.** In the archived implementation, parallel changes and regenerated release inputs repeatedly separated the
reviewed tree from the tested tree.

**Check.** Verify each link of the chain in [What blocks a merge](STANDARDS.md#what-blocks-a-merge) on its exact
SHA: the approved PR head with CI green, the squash commit on `main` with its own CI green, and the tag resolving
to that commit. For a returned review, verify the new commit and its Lesson against the
[checklist](STANDARDS.md#reviewer-checklist). Record any post-tag acceptance against the tag. Never rewrite
published history.

### T9. Independent jobs run in parallel, and one failure never cancels the rest

**Rule.** Jobs and cases that do not depend on each other run in parallel:

- every matrix sets `fail-fast: false`;
- the architecture matrix (x64, arm64) runs side by side;
- a job declares `needs:` only on a job whose output it consumes.

A red job does not cancel or skip its neighbours, so one run reports every failure. Each job writes its own
evidence ([T7](#t7-record-evidence-at-the-point-of-execution)), and a summary step aggregates the evidence of all
jobs for the commit's SHA. Cancelling a run in progress is allowed only when a newer commit on the same branch
replaces it.

**Why.** Archived end-to-end runs took 10 to 13 minutes each and stopped at the first red job, so defects were
found one per run. With failures collected in one run, several defects could be fixed in one batch. A push during
a run that mattered also cancelled it through its concurrency group, and its evidence was lost.

**Check.**

- Each `strategy` sets `fail-fast: false`, and each `needs:` names a consumed output.
- A deliberately red job leaves the other jobs running to completion, each with its own evidence file.
- The aggregated summary lists every job of the SHA with its outcome. A cancelled or skipped job appears as such
  ([T6](#t6-run-the-smallest-diagnostic-job-first)).

### T10. Optimize only what was measured

**Rule.** Caches, shards, larger runners and any further parallelism come only after the time per job and per step
has been measured from the run artifacts. Those durations are part of the evidence (T7). A change that optimizes CI
records the before and after durations, from the same jobs, in its pull request. Nothing is optimized on intuition.

**Why.** In the archived release, hours went into guesses that each cost a full run, and most were wrong. Three
measured experiments of a few minutes found the real cause. A proposed shortcut that skipped a duplicated check
would have saved about four minutes by removing part of the real install path.

**Check.**

- The evidence of every job carries the duration of each job and of each step.
- A pull request that touches caching, sharding, runners or parallelism shows the measured before and after for
  the affected jobs. The proof it gives keeps the same coverage, and only the time changes.

### T11. Prove the restart and resume invariants

**Rule.** Every phase with a daemon or a runtime kills it mid-round and proves the resume, then checks the
invariants after the restart:

- authentication is active;
- the API binds to loopback only;
- no partial state is left;
- no orphan process or worktree remains.

**Why.** In v0 a restart path skipped checks the install path had, and only a rehearsal found it.

**Check.** A test kills the daemon between a dispatch and its result, restarts it, and asserts the resume by
`dispatch_key` and each invariant.

### T12. Runners: hosted for pull requests, the Apple rehearsal only on authorized SHAs

**Rule.**

- Pull requests run on hosted runners only. No self-hosted runner runs a public pull request.
- The Apple rehearsal never runs on a pull request from a fork. It runs only on a SHA the maintainer authorized,
  as a dedicated user, with a per-job namespace, the engine self-test in the first 30 seconds and no prune.
- A job that uses an engine checks its environment invariants first and names the cause when one fails.

**Why.** A self-hosted runner on a public repository's pull requests is code execution on the operator's machine.
In omni, an engine network order defect cost many full runs before a three-minute self-test found it.

**Check.** The workflow triggers and conditions are read in review; the Apple job has no `pull_request` trigger from
forks.

### T13. The pull request body names the head, and CI checks it

**Rule.** The **Evidence** section of the pull request body has exactly one `- Head:` line with the full
40-character head SHA. CI fails when it is not the head, and runs again when the body is edited. A short SHA, a
second Head line or a SHA elsewhere in the text does not count. The title follows `type(scope): summary` with the
types `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci` and `chore`.

**Why.** In v0 PR bodies described earlier commits (stale SHAs, behaviour that had changed), and the evidence did not
match what was reviewed.

**Check.** The `pull-request` job compares the Head field with `github.event.pull_request.head.sha`;
`test/ci/checks.test.ts` proves that a wrong full SHA with the right short prefix elsewhere, a short SHA and two
Head lines are each refused with its diagnostic.

### T14. Scan for secrets and machine paths on the tree and the range

**Rule.** gitleaks scans the working tree and the commit range of every push and pull request, with a pinned
version verified by checksum; it runs in parallel with the other jobs (T9) and gates the merge as a required check.
A machine-path scan reads every tracked file (`git ls-files -z`), fails on user home paths and temporary machine
directories — the shared `/tmp` included, which belongs to the machine and to whichever process owns the name — fails
on a tracked file it cannot read, and reports how many files it read. A fixture that needs a path of its own makes one
with `mkdtemp`, and a value that must not exist is not a machine path (issue #34).

**Why.** In v0 a scan of the tree only passed a leak removed in the next commit, which the merge still carried into
history.

**Check.** The scan jobs run on every pull request; a deliberately leaked synthetic secret in a scratch branch turns
them red. `test/ci/checks.test.ts` proves the machine-path scan catches a marker in a UTF-8 file name, a shared
`/tmp` path (while a repository path under `tmp/` still passes), an unreadable tracked file and a scan that read
nothing, each with its diagnostic.

The Markdown linter follows the same rule as gitleaks: an exact dev dependency whose integrity `bun.lock` records, run
from the frozen install, never fetched through `npx` (A15). Its ignore set covers a `node_modules` at any depth, so a
green local run means what a green CI run means.
`test/ci/workflow.test.ts` refuses an `npx` or a floating version in the workflow, and `test/ci/markdown.test.ts` runs
the real linter with the repository's own configuration to prove that a vendored `node_modules` is skipped and a file
outside it is still linted.

### T15. A schema change is proven against the previous phase

**Rule.** Every store schema change ships a forward migration, tested on a database created by the previous phase's
tag. Until F8 no state is treated as persistent, and the migration is still tested.

**Why.** An installation that cannot migrate its own store forces a destructive reinstall at the first persistent
use.

**Check.** A test builds a database at the previous tag's schema, migrates it, and reads it back.

### T16. The Lesson a body cites exists in the standards

**Rule.** The **Lesson and retrospective** section of the pull request body is either `none` or one or more
`- Lesson:` / `- Seen again:` lines. Each line carries its citation as a backticked text, which must appear verbatim
inside the Lessons section of a file under `docs/standards/`, or as a `path#anchor` whose heading exists in the Lessons
section of that same file. HTML comments are dropped before the section is read, so the template's own commented
guidance does not count as a claim. Free prose is not a citation.

**Why.** PR #9 returned because its body claimed C7 (Seen again, class 17) and class 21 in
`STANDARDS.md#lessons` while the standards had no diff. The rule already existed; it was checked by hand.

**Check.** `scripts/ci/check-lesson.ts` reads the body from the environment and fails with the diagnostic that names
the uncited Lesson. `test/ci/checks.test.ts` proves it on a temporary body against the real standards: an uncited
Lesson, free prose, a missing section and an anchor that exists only in another standards file each fail, and an
existing Lesson, a same-file anchor and the template's commented guidance above `none` pass.

### T17. The Seen red table cites lines of the head

**Rule.** Every `path:line` in the **Seen red** table is a file of the head, and the line is inside that file. The
table has the three columns of the template and at least one row, every cell filled. An injected failure names what
was injected instead of a line.

**Why.** PR #1 and PR #9 rounds cited proofs (a `file:line`) that had not landed, and the inheritance map had a gate
while the Seen red table had none.

**Check.** `scripts/ci/check-seen-red.ts` parses the table and fails per citation. `test/ci/checks.test.ts` proves a
line past the end of its file, a file absent from the tree, an empty table and an empty cell each fail with their
diagnostic.

### T18. One red proof per guard, and the set is enumerated in one place

**Rule.** Every guard of the tree has at least one test that disables it or feeds the input it must refuse, and
requires that failure. The set is `scripts/ci/guard-registry.ts`: each guard names its red cases, and each case is
the exact name of a test in the file it names. A guard added without an entry, an entry whose guard no longer exists,
an entry without a red case and a renamed case all fail the check.

**Why.** Guards that ignored scan errors or skipped an unknown owner package passed, because no test failed when the
guard was disabled (PR #9 conditions).

**Check.** `scripts/ci/check-guard-reds.ts` discovers the guards — every `assert*` of
`packages/testing/src/guards.ts` and every `scripts/ci/check-*.ts` — and compares them with the registry.
`test/ci/checks.test.ts` proves an unregistered guard and a case the test file does not hold each fail, and that the
real tree passes.
