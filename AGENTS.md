# AGENTS.md

How a harness (coding agent) works in this repository. The rules are short; the details live in
[ARCHITECTURE.md](ARCHITECTURE.md), [PHASES.md](PHASES.md), [docs/standards/](docs/standards/STANDARDS.md) and
[docs/adr/](docs/adr/).

## Before you start

1. Read the brief. It names:
   - the base SHA, the scope, the acceptance criterion and what is out of scope;
   - the rules most at risk at its seams;
   - three to five [failure classes](docs/standards/failure-classes.md), each with where to look.
2. Read [STANDARDS.md](docs/standards/STANDARDS.md) and the two rule documents it links. Cite rule identifiers
   (`A6`, `T3`) in your approach.
3. Check the [inheritance map](docs/adr/0001-restart-and-inheritance-map.md). Code you bring from v0 or omni has a
   row there, or it does not enter.

## The rules

1. **One owner per change.** No scope growth inside a pull request.
2. **Approach before code.** Propose interfaces and a test plan, and wait for the reviewers' one answer. The approach
   can bar the change.
3. **Red first.** Every acceptance criterion and every fix gets a negative proof: a test that fails without the
   change. `prove <file:line>` reverts the line in a disposable worktree and requires red. The pull request cites the
   proof per line.
4. **Small commits, one pull request.** Each commit builds and passes the check. CI runs on the exact commit, and
   reviewers read that commit. An approval is invalidated when the SHA or the scope changes.
5. **Evidence, not claims.** The pull request body names the head SHA, and CI checks it. "It worked locally" is not
   evidence.
6. **Secrets.** Never in an argument, a log, a fixture or an error. Use `0600` files or the environment of the one
   process that needs them. The logger redacts and fails closed.
7. **Machines.**
   - Never touch an installation, container, volume, port or service you did not create for this task.
   - Prove ownership before you stop or remove anything.
   - No `sudo`, no global prune.
8. **Docs in the same pull request.** A behaviour change carries its documentation change. This repository is
   public: no machine paths, and no records with machine data.
9. **Never** merge, tag, publish, rewrite history or push outside the branch you own. The human merges; the tag and
   the release are the maintainer's.
10. **When blocked, stop and report.** Name the reason; never fall back silently.
11. **One toolchain.** Bun and TypeScript only, CI checks included (A23); no Python in the repository.

## When a review returns your change

The review carries the blocking findings, the Lesson text and a retrospective. Your fix pull request carries:

- the fix and its negative proof;
- the Lesson, or a **Seen again** line under an existing Lesson;
- any rule the Lesson changes.

The retrospective's record lands after the merge, in its own pull request ([STANDARDS, Order](docs/standards/STANDARDS.md#how-the-standards-change)).

## The flow

```text
card → brief → approach → plan → build (N candidates) → blind review → decision → single pull request
  → CI on the SHA → human merge → evidence → retrospective on RETURN
```

## License

Patrol is released under the MIT License: see [LICENSE](LICENSE).
