# Standards

How code is written, tested, reviewed and released in Patrol. These rules apply to people and to coding agents alike.

| Document | Covers |
| --- | --- |
| [architecture-and-code.md](architecture-and-code.md) | Layers and boundaries, ports and fakes, injection, typed states, fail-closed behaviour, output and secrets, processes, the store, runtimes, content, hygiene |
| [testing-ci-release.md](testing-ci-release.md) | Tests that can fail, barriers instead of sleeps, fake against real, real processes and engines, CI, evidence, review, release, parallel jobs, measured optimization |
| [failure-classes.md](failure-classes.md) | The numbered defect classes this project has already met, and where each one hides |
| [metrics.md](metrics.md) | Returned reviews per pull request and phase: classes, repeats, causes and the process action each one took |

Each rule states what to do, why (the defect that taught it) and how to check it. Each fact has one home. A rule lives
in one document and is referred to by its identifier (`A6`, `T3`), never copied, here or in `AGENTS.md`. An
architecture rule says what must hold; the procedure that proves it lives in a `T` rule.

## Terms

| Term | Meaning |
| --- | --- |
| Trust boundary | Where a safety step needs an input to proceed, such as the secrets that redaction needs (A7). |
| Port boundary | The code that calls a real adapter and turns its failures into values (A8). |
| Output boundary | The single path for human output: the logger and the one stdio module (A9). |
| Synthetic secret | A value made for a test, which nothing real accepts (A10). |
| Stop budget | The time a stop may take, which stays below the platform's grace (A12). |
| Teardown | The one routine that stops what a program started, and that every exit path awaits (A12). |
| Own | A resource proven to belong to this installation right before acting on it (A11). |
| Negative proof | Evidence that a test fails without the change it proves: `prove <file:line>`, an injected failure, or an equivalent contract test (T1). |
| Lesson | The entry a returned review adds under [Lessons](#lessons). |
| Retrospective | Why a returned defect was not caught before review, and what changes in the process ([Delivery retrospective](#delivery-retrospective)). |
| Failure class | A numbered defect class in [failure-classes.md](failure-classes.md). |
| Inheritance map | The table in [ADR 0001](../adr/0001-restart-and-inheritance-map.md) that maps every v0 and omni source file to port, rewrite or do not bring. |

## How the standards are used

1. **The brief.** Every brief:
   - links this page and names the rules that matter most for its seams;
   - names the three to five failure classes most likely at its seam, each with its "where to look", taken from
     [failure-classes.md](failure-classes.md) and [metrics.md](metrics.md);
   - cites the [inheritance map](../adr/0001-restart-and-inheritance-map.md) rows of the code it brings over.

   The author starts from those instead of choosing from the whole list. The template is
   [docs/templates/brief.md](../templates/brief.md).
2. **The worker** reads this page and the rule documents before writing code, and cites rule identifiers in the
   approach.
3. **The pull request** follows `.github/pull_request_template.md`: the rules touched, the classes checked, the
   negative proof per line, the evidence SHA, and the Lesson when it fixes a returned review.
4. **The reviewer** reads the diff against the rules and the [checklist](#reviewer-checklist). A finding cites the
   rule it breaks. A review ends in one of `APPROVE`, `APPROVE WITH CONDITIONS` (the conditions hold the merge) or
   `RETURN`, and names the SHA it read.

   **The approval on the head is enforced by process, not by GitHub.** The repository has one account, which
   authors every pull request, and GitHub does not let an author approve their own. Branch protection therefore
   requires the checks and a pull request but no approval. The maintainer decided this on 2026-12-13, and decided
   the same day that there will be no second reviewer account
   ([#2](https://github.com/patrolworks/patrol/issues/2), closed as not planned). The approval stays a process rule
   (T8): the verdict names the SHA it read, and the merge is pinned to that SHA (`gh pr merge --match-head-commit`),
   so a push after the approval makes the merge fail.
5. **The merge** is a squash merge: one commit on `main`, titled with the pull request title, whose message
   summarizes what the change does (not the list of its commits). The pull request body stays the canonical record,
   and the branch history stays in the pull request. A merge commit is used only when the maintainer asks for one
   (maintainer decision, 2026-12-13).

## What blocks a merge

A finding holds the merge only if it falls in one of these:

- **Acceptance:** the phase acceptance criterion is not met, or a test claimed for it cannot fail (T1).
- **Secrets:** a value can reach output, a file, an argument or an error unredacted, or a closed trust boundary
  degrades (A7, A9, A10, T5).
- **Ownership and orphans:** a stop or removal can touch a resource that is not proven own, or can leave a process,
  container, worktree or held port behind (A11, A12, T4).
- **State:** a change can make an unauthorized data change, lose data, or leave partial state on failure (A13, A19).
  Changes that a documented contract makes on purpose, such as an upgrade or a restore, are not findings.
- **Boundaries:** an import against the layer direction, extension code in the core, or code brought over without an
  inheritance map row (A1, A20).
- **Isolation:** a runtime runs a real harness with less isolation than its declared mode, or `local-trusted` is
  silent (A21).
- **Evidence:** the chain from review to tag is broken (T8), or a claim has no evidence (A18, T7). The chain has
  three links, each with its own proof:
  1. The **pull request head** is the commit reviewed and approved, with CI green on it.
  2. The **squash commit** on `main` is a new commit. It has its own CI run, green on its exact SHA.
  3. The **tag** points to that verified commit on `main`.

  When a phase requires a real installation from the tag, that acceptance runs after the tag, on the tag.
- **Lesson:** the pull request fixes a returned review but has no Lessons entry or **Seen again** line for it, or the
  returned review carried no [retrospective](#delivery-retrospective). The retrospective's record in
  [metrics.md](metrics.md) does not hold this merge: it lands after it, in the order below, and holds the phase tag.

Everything else is recorded as an issue and does not hold the merge.

## How the standards change

Every review that sends a change back adds what it taught:

- **Who and when.** The reviewer who returned the change writes the Lesson text in the review. The Lesson lands in
  the fix pull request.
- **Approving the fix.** The reviewer who approves the fixed commit confirms that the Lesson is there and that its
  check passes on that commit. Without the Lesson, the fix does not merge.
- **Repeated defects.** If the same defect was taught before, the returned review cites the existing Lesson instead
  of adding a new one, and adds a dated **Seen again** line to it.
- **Entry.** Each entry has a date, context (the pull request and the defect), a rule and a check. If the lesson
  changes a rule, the rule in the owning document is edited in the same pull request and the entry links it.
- **Obsolete rules.** They are marked `Superseded by <id> (<date>)` and kept, never deleted. The reason a rule
  existed is part of the record.
- **Review.** Changes to these documents are reviewed like code, in a pull request.
- **Order.** A returned review is closed in this sequence, and whoever gates each step checks it:
  1. **Return.** The review carries the blocking findings, the text of each Lesson or **Seen again** line, and the
     retrospective.
  2. **Fix pull request.** The author commits the fix, its negative proof, the Lesson or **Seen again** line, and
     any rule the Lesson changes. The approver checks all four on the fixed commit.
  3. **Merge** of the fix pull request.
  4. **Retrospective pull request.** From `main` after that merge, the reviewer opens a documentation pull request
     with the retrospective's rows and metric in [metrics.md](metrics.md). The process actions that live in the
     failure classes, the templates or a persona go in it too. It is never a commit offered to the fix pull request.
  5. **Tag.** The phase tag waits until every retrospective of the phase has merged.

### Delivery retrospective

A Lesson says what the defect was. The retrospective says why it reached review, and what changes so the next change
does not repeat it. Every `RETURN` carries one; the reviewer writes it in the review. The template is
[docs/templates/retro.md](../templates/retro.md).

1. **Classes.** The failure class of each blocking finding. A finding outside every class adds a class, or is marked
   `unclassified` with the rule it breaks.
2. **Repeat.** Whether the class was seen before, in an earlier pull request or an earlier round of this one. A
   repeat is recorded under **Seen again**, not as a new Lesson.
3. **Why it was not caught before review.** One cause per finding:
   - **absent:** no rule covers the defect;
   - **weak:** a rule covers it, but its check would not catch this case;
   - **not delivered:** the rule and its check were enough, but the brief, the template or the persona did not put
     them in front of the author;
   - **violated:** the rule reached the author and was not followed.
4. **Process action.** For each cause, one concrete change and where it lives: a new rule, a stronger check, a new
   failure class, or a brief, template or persona change. A Lesson or a rule it changes lands in the fix pull
   request; any other action lands in the retrospective pull request or in a named issue. The action may be
   `none: the rule existed and was violated` only the first time. A second violation of the same rule means the rule
   is not reaching the author: the cause becomes **not delivered**, and the action changes what the author is given.
5. **Metric.** One line for the pull request so far: returns, blocking findings, classes hit, and repeats over
   blocking findings.

From F2 on, Patrol records the class and the cause of every problem as structured data, and this metric is
generated from those records.

## Lessons

The lessons below were learned in v0 (the archived predecessor, cited as "v0 PR #n"). They hold here unchanged; new
lessons are added below them.

### 2026-12-12: a test that could not fail (v0 PR #1)

- **Context.** A truncation test placed a secret so that four characters fit before the cut and asserted only that
  the full secret was absent. The cut alone guaranteed that.
- **Rule.** T1: a test must fail when the property it names is broken.
- **Check.** The negative proof is recorded in the pull request for every acceptance and fix line.
- **Seen again (v0 PR #8):** the body claimed an abort test that the diff did not contain.
- **Seen again (v0 PR #13):** a condition added in answer to a second reviewer had no test; replacing it with `false`
  left every test green. A condition added in answer to any review is a fix and gets its own proof row.
- **Seen again (v0 PR #24):** two hardening changes (a session touch moved after the CSRF check, and the post-logout
  validity proof) stayed green with their lines reverted.
- **Seen again (PR #1):** CI checks with one red example each; see "a negative gate that passed what it should
  refuse" below.
- **Seen again (F2 A1b, PR #86):** the persona result examples were never parsed by the kernel, so they named input
  kinds the contract never sends; every example now parses with the producer/score schema and names the real task
  input kinds.
- **Seen again (F2 A4b, PR #84):** the Apple dispatch accepted any ref and the workflow used floating action tags;
  the dispatch proves a 40-hex SHA, the actions are pinned by commit, and the runner is the authorized one.
- **Seen again (I3 repair, PR #71):** the #70 prompt pinned the review `categories` as an array that the kernel
  rejects, and its test asserted that array; the prompt and the repair message use the kernel's object shape, and
  the test fails on the array form.
- **Seen again (F1b2b, PR #67, issue #64):** the `spawnApi` port guard outlived the refusing case and rejected
  during a later test; the guard is cleared on the child's close, so no timer outlives the case that armed it.
- **Seen again (F2 A5, PR #87):** the A/B scorer matched free text, so a `scoreResult`'s own `categories` key counted
  as a hit and its `candidate` key refused an arm; the unit is the parsed finding, located inside the case's file and
  line range.
- **Seen again (F2 A5, PR #92):** the report assumed the runtime captured the CLI's output, so the first real call
  would have thrown and a caught error would have recorded zero tokens, passing the cap vacuously; the run captures
  the JSON line itself, and a stand-in binary proves it end to end.
- **Seen again (F2 A5, PR #94):** the A/B spent thirty calls on cases whose patch input was empty, and the leak rule
  fired on the task's own vocabulary; a pre-flight now proves the four inputs, the prompts and the cap before the
  first call.
- **Seen again (F2 A5, PR #96):** the A/B's cases stated the defect and its exact line in the spec and the plan, so
  both arms were handed the answer; the cases describe the feature, the patch adds the code, and the pre-flight
  refuses the words `control` and `no defect`.

### 2026-12-12: a broken ancestor read as "absent" (v0 PR #1)

- **Context.** With the configuration directory as a dangling link, the secrets file returned `ENOENT`. The source
  reported "absent", the logger opened without the known secrets, and a synthetic secret reached stdout.
- **Rule.** A6.
- **Check.** Regressions for a dangling parent, a dangling grandparent, a parent that is a file, and a real-directory
  control.
- **Seen again (v0 PR #6, PR #8):** new code read secret files directly; a parser dropped unknown rows so every
  container read as absent.

### 2026-12-12: a PID is not a process identity (v0 PR #2)

- **Context.** The supervisor stored only a PID and used `kill(-pgid, 0)` as proof of ownership.
- **Rule.** A11.
- **Check.** A fake group whose recorded identity changes after spawn is never signalled.
- **Seen again (F1b1, PR #23):** the leader exit was read as group teardown, so a child in the group survived a
  stop; the stop checks the owned group after the leader exits and proves it gone. A PID that now names a zombie is
  gone, not a different process; only the start time is stable while a process exits. The harness/spec env could
  also override the temporary HOME; the reserved variables are composed last, and the test reads the child's
  effective HOME.
- **Seen again (F1b2b, PR #67):** the recovery reused the live-handle identity rule, which reads a gone leader as
  alive, so a crashed group with a surviving child would be signalled without identity; the recovered group is
  probed strictly (alive, gone, unproven) and an unproven group is a typed refusal with no signal.
- **Seen again (F2 A4b, PR #84):** the engine remove ran before proving the namespace label, and the residue list
  read only containers; the ownership label is proven right before the remove, and the list covers the labelled
  volumes and networks.

### 2026-12-12: a test shared state the real command does not (v0 PR #3)

- **Context.** Install and remove ran on one in-memory supervisor, so remove stopped nothing from a new process.
- **Rule.** T3: a test crosses the same process boundary as the real command.
- **Check.** Remove runs from a new process; the groups are gone and the port binds again.
- **Seen again (F1b1, PR #23):** destroy skipped the home removal and the entry deletion when the worktree removal
  failed; the cleanup runs in a finally and every failure is aggregated.
- **Seen again (F2 A4b, PR #84):** the engine contract asserted the fake's create-time ports, which the real engine
  only resolves at `start`; the ports are asserted on the started engine, and the reference cycle reads them there.

### 2026-12-12: a fixed timer reported success (v0 PR #3)

- **Context.** Remove stopped the supervisor on a fixed five-second timer; unit groups survived, and it reported
  "removed".
- **Rule.** A12.
- **Check.** Remove proves the unit groups gone before it reports success.
- **Seen again (v0 PR #6, PR #8):** persisted proof deleted after an unproven stop; a rollback keyed on a flag set
  after the call returned instead of the engine's state.
- **Seen again (F1b1, PR #23):** the run returned completed when the harness wrote no valid result; the result file
  is the proof of a completed turn.
- **Seen again (F1d-real-a, PR #62):** the version probe's deadline covered the exit but not the output read; one
  absolute deadline bounds the spawn, the exit, the read and the teardown, and a probe that does not end after
  SIGKILL is a typed refusal.
- **Seen again (F1b1, PR #23):** destroy read a `stopped` flag set before the teardown finished and skipped the
  teardown still in flight, so an abort returned with the group alive; the timer, the abort and the destroy start
  and await one teardown promise, and the abort regression proves the group gone when the run returns.

### 2026-12-13: safety set after exposure (v0 PR #4)

- **Context.** A database started with `trust` authentication on a published port, relying on a later unchecked
  edit.
- **Rule.** A7: a safety setting holds before the resource is reachable, and every step that establishes it is
  checked.
- **Check.** The protection is proven on the final running resource, from the client's path.
- **Seen again (v0 PR #13):** a refusal probe ran after the first writable step. Probe before any writable step.
- **Seen again (v0 PR #16):** a refused logout still sent an expiring cookie. A refusal sets no cookie.
- **Seen again (F1d-real-a, PR #62):** the token's type and mode were proven with `lstat` and the file was opened
  again by path; the proof and the read are one `O_NOFOLLOW` open, an `fstat` and a read on the same descriptor.

### 2026-12-13: a restart that installs (v0 PR #6)

- **Context.** Restart ran the install first and created resources when nothing was installed.
- **Rule.** A13: restart and remove act only on what the record and the engine prove installed.
- **Check.** Restart and remove on an empty home create nothing.

### 2026-12-13: a captured listing committed with live secrets (v0 PR #8)

- **Context.** A full engine listing from a working machine was committed as a fixture to a public repository. Hand
  redaction missed credentials. They were rotated and the branch rewritten.
- **Rule.** A10: a fixture from a real system holds only the parser's fields, captured from resources made for the
  capture.
- **Check.** A test fails on any fixture key outside its allowlist; gitleaks scans the tree and the commit range.

### 2026-12-13: a durable object that needs a deleted resource (v0 PR #13)

- **Context.** A durable container referenced a one-time password file deleted after install; the first stop and
  start failed.
- **Rule.** A13: a durable object never references a one-time resource.
- **Check.** A stop and start of the durable object, then a login and a read.

### 2026-12-13: a rewrite re-learns solved problems (v0 PR #8, PR #13, PR #16)

- **Context.** The v0 rewrite lost three solutions its predecessor had, and replaced an exact `Origin` check with a
  weaker mechanism the reviewer approved as stronger.
- **Rule.** A20: every source brought over has an inheritance map row. A replacement closes every threat the original
  closed, or says which it leaves open.
- **Check.** The inheritance-map gate in CI, and checklist item 14.
- **Seen again (F0b, PR #9):** the family redaction policy replaced v0's generic BEGIN/END block with labels ending
  in PRIVATE KEY or CERTIFICATE; a PGP private key block went through unmasked. The generic block is back, with a test.

### 2026-12-13: a login throttle that concurrent requests bypass (v0 PR #24)

- **Context.** The throttle read the failure count, added one in code and wrote it back. Twenty parallel wrong
  logins left the count at 1, and the twentieth, with the right password, signed in.
- **Rule.** A19: a security decision is taken on what one atomic statement returns.
- **Check.** A real concurrency test against the store: 20 parallel logins, one count, the right password refused
  while locked.
- **Seen again (F1b2a, PR #40):** a second loop read a running card as orphaned and blocked it without checking the
  round's live lease, and the finish fence ignored the lease expiry; the fence now requires the owner and a live
  lease, the turn renews it, and a second loop does nothing while another owner holds the round.
- **Seen again (F1b2b, PR #67):** the recovery removed the record and the worktree before the lease was claimed, so
  an expired lease failed the decision after the removal and the next tick would re-run; the lease is claimed
  before the recovery, and a producer result is never adopted (its outputs, gates and commit need the live
  worktree).

### 2026-12-13: an unknown probe read as the wanted answer (v0 PR #24)

- **Context.** After logout, a validity probe that failed (timeout) read as "revoked", and the direct revocation was
  skipped. The doctor reported success with a live admin session.
- **Rule.** A5: every absence or revocation probe is tri-state (`yes | no | unknown`), and `unknown` never reads as
  the wanted answer.
- **Check.** A test where the probe throws ends in a named failure or the fallback action, never in success.
- **Seen again (F1b2a, PR #40):** a missing or unreadable output became an empty string, so the plan gate passed
  with no requirements; a missing required output is a typed gate failure, and a plan without an R-id is refused.
- **Seen again (F1b2a, PR #40, the E2E flake):** an `EPERM` from a group whose member was trying to exit (macOS
  stat `?NE`, the `E` flag) read as an unprovable live group and refused the stop; an exiting member is present and
  is polled, and only a non-exiting member the process cannot signal is a typed refusal.
- **Seen again (F1b1, PR #23):** a failed `ps` or an `EPERM` on the group probe read as "gone", so a stop could
  report success with the group alive; the probe is a typed `group` refusal, and a group whose identity cannot be
  proven is never signalled.

### 2026-12-13: a negative gate that passed what it should refuse (PR #1)

- **Context.** Each CI check of F0 was written with one red example. Review found the inputs that slipped past: the
  inheritance-map gate skipped a row without backticks (197 rows, 0 errors, exit 0); the machine-path scan skipped a
  tracked UTF-8 file name that `git ls-files` C-quoted, read one safe file and exited 0; the pull request check
  passed a wrong full Head because the right short prefix appeared elsewhere in the body. The step that proved the
  map gate goes red accepted any non-zero exit.
- **Rule.** T1: a negative gate proves the condition and the expected diagnostic. A non-zero exit is not enough, and
  one red example is not enough: the proof covers the inputs that slip past the check (a malformed row, an
  unreadable or oddly named file, a near-match). A row, file or field the check cannot read is a failure, never a
  skip (failure class 13).
- **Check.** `test/ci/checks.test.ts` asserts the exit code and the diagnostic of every case. The pull request
  runs the suite against the code before the fix and shows it red (at 77ca671, 10 of 18 cases fail).
- **Seen again (PR #15):** the Lesson gate kept the heading anchors of every standards file in one set, so
  `standards/b.md#x` passed when the heading was in `standards/a.md`. A citation belongs to the file it names, and
  the red case for a near-match stays with the case for the rule.
- **Seen again (PR #38):** the new `doctor` check answered `yes local-trusted` from a literal in its own body, so it
  could not fail, and its trust check answered `yes` on any trust file that parsed — a record for another repository,
  or an empty list, passed. A probe reads the state it reports (the mode from the composition root, the opt-in
  through `optInFor` by canonical path and root commit) and no record of a different subject ever answers `yes`. The
  lookup it relies on then ran git with `HOME` set to the inspected checkout, so a `.gitconfig` committed there was
  the global configuration: a probe runs under its own declared environment (no global or system config, the
  operator's home), never under the subject's.
- **Seen again (PR #63):** one state, one refusal. `patrol trust` threw a raw exception on a trust file that
  `patrol trust --revoke` refused with a typed line — the same file, two entry points, two answers — and a new git
  call in the run's pre-checks rebuilt the environment instead of using the one the PR #38 round established. A
  caller reads the state first and refuses the way its sibling does, and every git call takes the shared
  `checkoutGitEnv`. The wiring round repeated the same shape three times: a loop asked a CI port that this phase does
  not have and threw instead of settling the card, a revision reached the evidence validator as the literal `HEAD`,
  and the composition root's refusal surfaced as "invalid arguments". A port, a revision and a message each have one
  meaning, and a value is resolved where it is produced, not where it is written.
- **Seen again (PR #75):** a new guard was written, given its red case and registered in `guard-registry.ts`, and never
  run against the live tree, so a violation in product code would still have passed CI green. A guard is part of the
  gate only when the live-tree case asserts it: the registry proves it has a red, the tree proves it runs.
- **Seen again (failure class 13):** v0 PR #4 (a negative login probe counted any error as a rejection) and v0 PR #8
  (a tree-only secret scan passed a leak still in the range). This is the same class in this repository's own CI.
- **Seen again (F1a1, PR #16):** the kernel's crypto exception allowed the whole module and `contract_valid` was
  true for empty input; the proof must challenge the property (only `createHash`; every task names its proof), not
  enumerate cases.

### 2026-12-13: a voted criterion placed in a phase that cannot run it (PR #1)

- **Context.** PHASES put the 20-parallel-logins proof in F1, while login arrives in F5. The F1 row promised one
  real harness while the inheritance map placed two in F1. The opt-in to `local-trusted` and the explicit selection
  of an extension were voted as conditions, but the text only recorded the mode and allowed automatic selection of a
  single candidate.
- **Rule.** A20, and the gate rule of every phase: each acceptance line is a test that can run in that phase.
- **Check.** The reviewer reads each voted condition against PHASES, the ADRs and the map, and each acceptance line
  names something that exists in its phase.

### 2026-12-13: an inherited test placed by its folder, not its behaviour (PR #1)

- **Context.** The inheritance map placed every file under omni's `packages/testing/src/` in F1 as "the fake world".
  That put the fake GitHub, the publisher, the pull request review suite (`/review`, providers) and the quota
  fallback suite in F1, while PHASES puts pull request review in F4 and quota in F3. A test of an exact-file rule
  (`scoring.test.ts`) fell to its folder's default phase. Two sources were classified by their names:
  `reconcile/trace.ts` (Markdown trace sanitization, used by the outbox) and `reconcile/context.ts` (the reconcile
  loop's shared context) were marked as the trace and context extensions. The gate validated the citation, not the
  behaviour.
- **Rule.** A20: a row is decided by what the file does, read in the file, at the first phase where that behaviour
  can run. A suite that proves several phases is a `rewrite`, and its note names the subset of each phase. A test
  follows the row of the source it proves.
- **Check.** The author reads each inherited test's titles and each source's exports before writing its row; the
  reviewer samples rows against the pinned source. The gate checks the form; only reading checks the behaviour.
- **Seen again (failure class 17):** v0 PR #4 (fixes claimed with no test in the diff). Here the claim was a map row
  whose phase the file does not support.
- **Seen again (F0b, PR #9):** F0 named omni's host `fitness.test.ts` the import guard by its name; it is the
  600-line limit (found in F0b).
- **Seen again (PR #1, the next round):** rows still kept as a whole `port` held a backend or an engine of another
  phase: the forge contract suite ran the local, GitHub and Forgejo backends, and the test store helper created a
  disposable PostgreSQL. An audit of every F1 row for later-phase markers then moved the store's quota, deploy,
  review, context and console-view files to their phases. Check each backend inside a suite and the real engine of
  each helper, not only the file's purpose.
- **Seen again (F2 A1b, PR #86):** a mechanical `/sandbox` rewrite left a wrong result path and a network sentence
  that contradicted the stage contract; the content is checked against the effective contract, and the scout is
  deferred to A3 where its consumer exists.
- **Seen again (F2 A1b, PR #88):** the same rewrite left `the repository root/` inside code spans and a shell
  redirection to a file called `the`; the residue test refuses any rewritten path fragment in the content.
- **Seen again (F2 A1b, PR #89):** the skills named inputs the loop never sends (`issue.md`, `telemetry.json`,
  `candidate.diff.txt`) and outputs in prose; the content test derives the input paths and the output filenames from
  the kernel and refuses anything else.
- **Seen again (PR #1, the round after):** two whole ports were still wrong: an inherited live harness test that
  instantiates the OpenShell runtime sat in F1, and the fake-world builder that imports PostgreSQL, the GitHub fake
  and memory sat in F1 as a port. The fix was mechanical, not another reading: every port's imports were resolved
  against the map, and a port may only import what its phase or an earlier one brings. That audit changed 52 rows
  and added 215 for files no row covered (omni's `contract/`, `plugins/`, `scripts/`; v0's `.gitleaks.toml`, whose
  secret rules this repository now carries). [The audit](../adr/0001-audit.md) records the runtime and the imports
  read for each F1 and F2 row. Check the runtime and the effective imports of the executed path, and that every
  tracked file of the source has a row.

### 2026-12-13: a diagnostic written into the artifact it guards (PR #15)

- **Context.** The CI summary step pipes its stdout into `$GITHUB_STEP_SUMMARY`. The renderer that guards the
  summary printed its own failure with `console.log`, so a diagnostic would have landed inside the summary and the
  job log would have stayed empty. In the same pull request the Lesson gate read the body's Lesson section before
  dropping HTML comments, so a body carrying the template's own commented guidance above `none` was refused, and
  its anchors were pooled across every standards file.
- **Rule.** T7 and T16: an artifact's guard keeps the artifact clean — its diagnostics go to stderr and its stdout
  carries only the artifact. A section is read as a reader sees it, with its comments dropped, and a citation is
  resolved in the file it names.
- **Check.** `test/ci/checks.test.ts` reads the two streams apart for the summary ("a failed summary keeps its
  diagnostic out of the summary"), and proves the same-file anchor and the commented `none` of the Lesson gate.

### 2026-12-13: a probe snapshot does not authorize a later signal (PR #23)

- **Context.** A group signal refused with `EPERM` was replaced by signals to every PID read from one `ps` snapshot;
  a member that exited between the snapshot and the signal could have its PID reused, and the signal would reach a
  neighbouring process. In the same teardown every wait took a fresh stop budget, so a leader that exited late
  restarted the TERM grace and a stop could take several budgets.
- **Rule.** A11: a live handle or a live group is the only proof for a signal; a snapshot read earlier proves
  nothing at signal time, and a refusal is a typed failure, never a list of targets. A12: one stop starts one clock;
  the TERM grace and the hard limit are absolute, and the total stays inside one stop budget.
- **Check.** A backend at the adapter boundary refuses the group signal with `EPERM` and receives no positive-PID
  signal; a fake-clock test with a late leader and a surviving child proves one SIGKILL at the absolute TERM
  deadline and a total inside one budget.

### 2026-12-13: a gate name is a claim (PR #28)

- **Context.** The F1d acceptance preparation named a stop-plus-fresh-run gate `kill-resume`; the evidence would
  have recorded a pass for an acceptance line the run never reached (no kill, no dispatch-key resume), and its
  "resume" published a second time for one dispatch.
- **Rule.** A gate is named after what its leg proves. A name the leg has not earned — kill, resume — stays
  reserved for the run that proves it; a harness that checks trust reads the record and never writes it; a
  failed gate carries its reason, and no evidence is written with invented values.
- **Check.** Review refuses a gate name the leg cannot produce; the preparation records `group-stop` until
  F1b2b proves a real kill and a dispatch-key resume.
- **Seen again (PR #28):** the same return also caught the harness granting its own trust opt-in, swallowed gate
  reasons, and a zero persona digest reaching the evidence file.

## Reviewer checklist

1. **Scope and layers.** Does the diff stay inside the phase's scope, follow the import direction, and keep
   extension code out of the core? (A1)
2. **Seams.** Does every new seam come with its port, fake and fake-against-real contract suite in this pull
   request? (A2, T3)
3. **Injection.** Is the process (env, `HOME`, cwd, clock, argv) read only in a listed composition root or real
   adapter, with no machine or user path in code? (A3, A4)
4. **States.** Is every decision taken on a typed state, with "absent" proven against broken ancestors and every
   probe tri-state? (A5, A6)
5. **Closed branches and errors.** Does a missing redaction input give the fixed line, a non-zero exit and an empty
   sink? Does invalid input give a structured diagnosis, with the original cause kept and no persistent change?
   (A7, A8)
6. **Secrets.** Does a synthetic secret, fed to every new input, stay out of stdout, stderr, files and errors, also
   across a truncation? Is machine output limited to its schema? (A9, A10, T5)
7. **Ownership and teardown.** Is every stop or removal limited to resources proven own right before acting, within
   the stop budget, with no orphan and neighbours intact? (A11, A12, T4)
8. **State.** Does a repeated run converge, does a failure undo what it created, and does a `check` make no
   persistent change? Does a refusal leave the tree as it was, set no cookie, and run every probe before any writable
   step? Is a durable object proven by a stop and start? Is every security decision one atomic statement with a
   concurrency test? (A13, A19)
9. **Proof.** Was each acceptance and fix line seen red with its property broken, then green with it restored? Does
   it control order with barriers and an injected clock, not sleeps? (T1, T2)
10. **Evidence and promotion.** Is each link of the chain verified on its exact SHA? Does evidence back every claim?
    (A18, T6, T7, T8)
11. **CI shape.** Do independent jobs run in parallel with `fail-fast: false`, each with its own evidence? Does a CI
    optimization show measured before and after durations? (T9, T10; a finding here is an issue, not a merge gate)
12. **Lesson and retrospective.** If this pull request fixes a returned review, does it carry its Lesson or
    **Seen again** line, with the check passing on the fixed commit, and did the returned review carry its
    retrospective? If this is a retrospective pull request, is it based on `main` after the fix merged?
    ([Order](#how-the-standards-change))
13. **Known classes.** Does the pull request list the failure classes it was checked against, starting with the ones
    its brief named? A defect in a class the brief named or the author listed is **violated**. A defect in a known
    class the brief did not name is **not delivered**, and the action changes how briefs pick their classes.
14. **Inheritance.** Does every source brought over have its map row, and does each ported mechanism keep the
    guarantees of the original? A mechanism that replaces an original closes every threat the original closed, or
    says which it leaves open. A review decision that replaces a mechanism lists those threats. (A20)
15. **Runtimes and content.** Does a run record its runtime mode, refuse third-party inputs outside OpenShell, and
    keep persona content as data that grants no permission? (A21, A22)
