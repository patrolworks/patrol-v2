# Phases

Each phase has:

- a scope;
- a demonstrable acceptance;
- CI on the exact SHA and its evidence;
- where there is a process, a test that kills it mid-round and proves that it resumes.

A phase ends with an annotated tag on a verified commit on `main` (a squash merge)
([STANDARDS, What blocks a merge](docs/standards/STANDARDS.md#what-blocks-a-merge)).

The order puts a thin end-to-end path first, then thickness:

- personas come early, because they are the product;
- the real forge comes before packaging;
- OpenShell comes before production use;
- the extensions come last, as replacements for defaults that already work.

Installation, update and rollback gate the first persistent use and need two real versions.

| phase | scope | demonstrable acceptance |
| --- | --- | --- |
| **F0** docs and guardrails | ARCHITECTURE, AGENTS, PHASES, the standards (the failure classes, public), ADRs 0001–0005, templates and the docs CI. Then the guardrail code: the CLI skeleton, strict configuration, the fail-closed redacting logger, a typed doctor and `evidence.json` | the reviewers approve; CI is green (gitleaks on the tree and the range, markdown and link lint, the pull request body SHA, the title, the machine-path scan, the inheritance-map gate); branch protection is on |
| **F1** vertical slice | the minimum kernel (states, rounds, gates, schemas); the orchestrator with the `local-worktree` runtime; the deterministic fake harness in CI; one real harness adapter (Claude; the second harness is F3) and one real local persona run; the local Git forge; the SQLite store; the API on loopback with a token, the Host allowlist and the exact `Origin`; evidence | a card runs end to end (brief → approach → build → review → decision → branch), deterministic in CI; a real local run produces a branch and evidence only after the operator's explicit opt-in to `local-trusted`, with the mode in the envelope, the evidence and `doctor`; without the opt-in the run is refused; a kill mid-round resumes; the restart invariants hold; no orphan process, the port unbound, the worktree removed; F1 runs without Docker |
| **F2** personas, problems and the contract | the plugin loader and validator; the initial persona bundles (`reviewer`, `developer`, `patrol-workflow`) as content with their own versions and digests; the canonicalization rule; the review rubric with its canonical digest; the A/B runner with the registered threshold and the operator report; data overlays; `problems` with a structured class and cause; the improvement card stub; the contract proven locally with the reference extension; the engine port (fake, Docker, Apple) | the same card runs with real personas; an invalid persona is refused with zero effect; the class is recorded, and its second occurrence is `not_delivered`; the reviewer A/B promotes the bundle on the held-out decision run ([docs/runbooks/a5-ab.md](docs/runbooks/a5-ab.md)); the reference extension installs, runs and is removed from a local OCI layout with zero pull; the Docker job runs, path-filtered; the isolated, authorized Apple suite passes |
| **F3** parallel, rubrics and selection | N candidates, simultaneous cards, quota per harness, a second harness, blind cross-review, rubrics, deterministic selection, leases and one integrator | two cards with three candidates each run in parallel; an exhausted quota spends no attempt; an approval is invalidated on a SHA or scope change; no file conflicts |
| **F4** real forge | the GitHub App, the publisher, the single pull request, the CI watcher, the human squash merge, the evidence chain (head → commit on `main` → tag), pull request review and fix | a real pull request with a generated body; CI checks the SHA; the merge and the tag are the maintainer's |
| **F5** front end | the shell with the v0 authentication (session, CSRF, Host allowlist, atomic throttle, a cookie without `Max-Age`, the doctor challenge, tri-state probes); the board, live runs, rubrics, personas, problems and metrics; the external MCP edge | the flow is operable from the UI; the v0 authentication tests are ported, including the browser end-to-end proof: 20 parallel logins, one count; the browser never talks to an extension |
| **F6** omni and OpenShell | omni implements `runtime/v1`; `local-worktree` → `openshell` by explicit selection | the same card runs on both runtimes; the port suite is green on the fake, the local worktree and OpenShell; isolation is proven (network denied, credential markers) |
| **F7** trace and context | tracepatrol (telemetry ingestion, memory, A/B) and contextpatrol (documentation and codebase context), each through its kind adapter | the memory A/B shows a measured gain; Patrol stays intact without trace and context |
| **F8** operation and 0.1.0 | the supervisor, install, remove and restart, atomic update and rollback, backup and restore with an injected failure, two real versions | install, update, rollback and remove on Linux and macOS from the tag; the Mac rehearsal; the restart invariants proven |

## Rules that gate every phase

- **Proof:** a negative proof for every fix and every acceptance line.
- **Probes:** tri-state.
- **Security decisions:** atomic, with a real concurrency test.
- **Evidence:** on the exact SHA.
- **Records:** curated.
- **The operator's installation:** never touched in CI.
- **Process:** the kill-mid-round resume test and the restart invariants.
- **Inheritance:** a map row for everything ported.

## Conditions per phase

These are the conditions voted with the architecture.

- **F1:**
  - the acceptance preparation harness and its runbook: [docs/acceptance-f1d.md](docs/acceptance-f1d.md)
    (`bun run acceptance --repo <dir>`; seven gates around the stub turn until the real run);
  - an explicit opt-in to `local-trusted`, given by the operator for a trusted checkout and recorded; without it
    `local-worktree` refuses to run;
  - `mode=local-trusted` in the envelope, the evidence and `doctor`;
  - a repository with third-party inputs refused outside OpenShell;
  - the harness's native sandbox with a temporary `HOME`;
  - a live test: one real Claude turn in `local-worktree`, with no Docker or OpenShell module on its import path
    (the inherited live harness test runs in OpenShell and moves to F6);
  - the SQLite single writer, proven on the store with real concurrency: 20 processes racing one conditional
    `UPDATE … RETURNING` (the primitive the F5 throttle uses) give exactly one winner and the exact count, and
    20 parallel claims of one round give one lease. The browser login proof is F5;
  - `busy_timeout`, `synchronous` and the file modes declared;
  - the `VACUUM INTO` restore test;
  - the restart invariants.
- **F2:**
  - the content version and digest, independent of the product tag, and the loader takes a bundle path;
  - the canonicalization rule fixed;
  - the contract proof bounded to its shape: kinds with cardinality and `optional`, explicit selection or refusal,
    recorded, `0600` injection, a local OCI layout and zero pull;
  - the contract proof never blocks F1;
  - the Docker job, path-filtered;
  - the Apple suite, isolated and authorized.
- **F5:**
  - the browser end-to-end authentication proof: 20 parallel logins against the real store, one count, and the
    right password refused while locked.
- **Every phase:**
  - a forward migration for every schema change, tested on a database from the previous phase;
  - HTTP/JSON with SSE for control, streaming and the BFF, and MCP only at the edge.
- **F8:**
  - the Apple rehearsal never runs on a pull request from a fork;
  - it runs only on a SHA the maintainer authorized, as a dedicated user with a per-job namespace, the engine
    self-test in the first 30 seconds and no prune.
