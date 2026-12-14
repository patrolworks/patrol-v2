# Architecture

Patrol orchestrates software development flows with personas and agents. Work runs in parallel and goes through
reviews and decisions, with evidence and a continuous-improvement loop. This document is the architecture approved
for v1 on 2026-12-13. The decisions behind it live in [docs/adr/](docs/adr/), and the phases that build it in
[PHASES.md](PHASES.md).

## What Patrol is, and what it is not

Patrol is the core product, and only Patrol has a user interface. Three independent extensions improve it. Each is a
product with its own repository and native API, and each is usable without Patrol:

- **omni:** the OpenShell execution runtime (sandbox, policy and credential providers);
- **tracepatrol:** telemetry ingestion and memory;
- **contextpatrol:** documentation and codebase context.

Patrol works without any of them. The orchestrator is Patrol itself, not an installable module. The module contract
serves only external extensions ([ADR 0002](docs/adr/0002-layers-and-boundaries.md)).

## Layers

One repository and one product tag.

```text
apps/patrol    CLI, daemon, HTTP/JSON API with SSE, external MCP
apps/shell     the only UI; talks only to the API
      |
packages/orchestrator   reconcile loop, job and run scheduler, runtime port, harness adapters,
                        publisher, outbox, store, problems, persona and plugin loader, extension client
      |
packages/kernel         pure, no I/O: flow states, rounds, scoring, gates, rubrics,
                        envelope, result and score schemas
      |
packages/platform       configuration, redacting logger, secrets, doctor, evidence, engine (docker|apple),
                        supervisor, install, update and rollback
packages/contract       the external extension interface: manifest, kinds, telemetry envelope
packages/testing        the fake world and the port contract suites
content/personas        personas and skills: versioned content with its own digest
content/rubrics         the review rubric: versioned content with its own digest
```

- **Import direction:** `kernel ← orchestrator ← apps`, and `platform ← orchestrator`.
  - The kernel imports nothing.
  - The shell talks only to the API.
  - `contract` is imported by the orchestrator's extension client and by extensions, never by the kernel.
- **Guard:** a CI check fails any import outside this direction.

## The flow

```text
card (issue or request) → brief (base SHA, scope, acceptance) → approach (a stage that can bar)
  → plan → build (N candidates in parallel, one worktree or sandbox each)
  → blind review by a harness that did not produce (rubric) → deterministic decision in the kernel
  → single pull request → CI on the SHA → human squash merge → evidence (head → commit on `main` → tag)
  → retrospective on every RETURN
```

- **Parallelism** applies only to independent tasks. Each resource (paths, repositories, ports) has a lease, and one
  integrator arbitrates overlaps.
- **An approval is invalidated when the SHA or the scope changes.**
- **Reconcile** is idempotent, and a turn resumes by its `dispatch_key`. Killing the daemon mid-round is part of every
  phase's acceptance.
- **A decision the kernel cannot make** (no eligible candidate after the attempt limit) becomes a blocked card that
  names the reason. There is never a silent fallback.
- **Every transition** records the SHA, the run, the persona digest and the rubric digest. The pull request body is
  generated from those records, and CI checks that the SHA in the body is the head.
- **External effects** (push, comment, pull request) go through the outbox with an operation identifier. They are
  reconciled before they repeat.

The flow and the decision rules are in [ADR 0003](docs/adr/0003-flow-and-decision.md).

## Personas, plugins and improvement

- **A persona or skill** is a declarative bundle (`plugin.json`, `agents/`, `skills/`, later `rubrics/`) with a digest.
  The F2 review rubric is its own content under `content/rubrics/review`, digest-pinned and written whole to the
  reviewer; per-stage rubrics inside a bundle are F3.
  - The validator rejects invalid frontmatter, broken references and oversized files.
  - The digest is computed over normalized content: sorted paths, LF line endings, the digest field excluded.
- **The content has its own version and digest,** independent of the product tag. The loader takes a bundle path, so
  promoting a persona needs no core release. Content moves to its own package when a second consumer appears or its
  release cadence diverges from the core's.
- **An agent** is one execution, with the persona digest, executor, model, policy and budget pinned. The envelope
  carries `profile_sha256`.
- **A persona never rewrites itself at runtime.** Adaptation during the flow is data only, pinned per attempt in the
  step context: repository instructions, the handoff, retrieved lessons and the previous round's feedback.
- **A content change** is a new version by digest, produced by an improvement card, reviewed, and promoted by an A/B
  comparison with a measured gain. Persona and feedback never grant permissions.
- **Every gate failure, CI failure or RETURN** becomes a `problems` record with a structured `failure_class` and a
  cause (`absent | weak | not_delivered | violated`). The second occurrence of the same class is `not_delivered` and
  triggers an improvement card. The classes are in
  [docs/standards/failure-classes.md](docs/standards/failure-classes.md).

## Execution runtimes

One port with three implementations. The port is the omni turn port: create the sandbox, put and read files,
detached exec, live read, cancel and destroy. The rules are in
[ADR 0004](docs/adr/0004-runtimes-and-isolation.md).

| runtime            | use                                          | isolation                                                                                                                                                                                                                                                                      |
| ------------------ | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `process`          | CI only, with the deterministic fake harness | none; **refuses a real harness by construction**                                                                                                                                                                                                                               |
| `local-worktree`   | the minimal local stack and local tests      | a disposable `git worktree` at the base SHA; its own process group; a minimal environment allowlist; a temporary `HOME` with only the harness's own auth; the harness's strictest native sandbox; no forge token; timeout and kill-group. Declared as **`mode=local-trusted`** |
| `openshell` (omni) | real use                                     | VM, Landlock, network policy, credential markers                                                                                                                                                                                                                               |

- **`local-trusted` needs an explicit opt-in** by the operator for a trusted checkout, recorded; without it
  `local-worktree` refuses to run. A worktree, a temporary `HOME` and a process group give lifecycle control, not
  file system or network isolation.
- **`local-trusted` is never silent.** The mode is recorded in the envelope and the evidence of every run, and
  `doctor` shows it.
- **It is refused for a repository whose inputs come from third parties** (issues, pull request comments, external
  dependencies), unless the runtime is OpenShell.
- **The threat is accepted and named:** a harness under the operator's uid can read what that uid reads, including
  the operator's own secret files ([ADR 0004](docs/adr/0004-runtimes-and-isolation.md)).
- **A `container` runtime (docker or apple) stays possible** behind the same port. It is not on the critical path.
- **The same harness adapter runs on every runtime.** The port suite runs against the fake, the local worktree and
  OpenShell.

## Store

- **The core store is SQLite in WAL mode, behind a store port, and the daemon is its only writer.** The CLI and the
  shell write through the API.
- **Security-atomic paths** (login throttle, session revocation, approval invalidation) decide on one statement
  (`BEGIN IMMEDIATE` with `UPDATE … RETURNING`). Each carries a real concurrency test against SQLite.
- **`busy_timeout`, `synchronous` and the file and directory modes** are declared.
- **The backup** is `VACUUM INTO`, with a restore test from F1.
- **Schema changes:** until F8 no state is treated as persistent, yet every schema change ships a forward migration,
  tested on a database from the previous phase.
- **Extensions** bring their own databases behind their APIs. Patrol never shares tables with them.

## Front end, API and MCP

- **`apps/shell` is the only UI.** It is born with the v0 authentication: session, CSRF, Host allowlist, atomic
  throttle, a cookie without `Max-Age`, the doctor challenge and tri-state probes.
- **The API exists from F1.** It binds to loopback only — the factory refuses any other hostname before a socket
  exists — and every request passes the gates in order before a handler runs: strict `Host` parse (`127.0.0.1`
  with one optional port; a missing `Host` is refused, never taken from the URL) → 421; exact `Origin` (a foreign
  `Origin` is refused on every method; a missing one is accepted only on `GET`) → 403; a `?token=` query string is
  never accepted → 401; bearer token from a `0600` file created once with `O_EXCL` under a proven parent, compared
  in constant time over SHA-256 digests → 401. `/health` passes the `Host` and `Origin` gates and waives only the
  token. The board read routes (`GET /board`, `GET /cards/:id`, SSE `GET /events` with cursor replay and a polling
  live tail) consume the `BoardReader` port; until its real implementation lands (F1b) the daemon leaves it unwired
  and answers those routes 503 explicitly. `GET /doctor` returns the typed checks in-process. The full browser
  authentication arrives with the UI (F5).
- **The browser never talks to an extension.** The UI calls Patrol, and Patrol calls the extension's native API and
  returns the typed envelope (BFF). No extension credential reaches the browser.
- **Patrol-to-extension control, live streaming and the BFF projection use typed HTTP/JSON with SSE.**
- **MCP is only an edge,** for external operators, tools and host-side queries. It is never the UI's control path and
  never runs inside a sandbox. Context and memory reach an agent as `context.md` and `memory.md` files placed before
  the turn.

## Extensions and the contract

- **Extensions are reached only through the contract.**
  - `uses` names a **kind**, never an extension, with a cardinality (`one | many`) and `optional`.
  - Selection is explicit or refused, and it is recorded. A single candidate is never selected automatically; an
    optional kind with no selection is absent, recorded.
  - Resolved endpoints are injected through a `0600` read-only file.
  - There is no extension-to-extension edge.
- **The contract is proven locally in F2** with a reference extension: a local OCI layout, zero pull, and the steps
  parse → negotiate → check → verify → load → create → health → record.
- **`@patrolworks/contract` is published with its own semver** when the first external extension needs it.
  Extensions depend on it, never on a Patrol commit.
- **The compatibility matrix** (Patrol `main` against the latest tag of each extension) is a CI job. An integration
  milestone is a green matrix row, not a combined tag.

The contract and the selection rules are in [ADR 0005](docs/adr/0005-contract-and-hub.md).

## Non-functional requirements

| area              | requirement                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI                | A fast check under 5 minutes against fakes. F1 runs without Docker. The real Docker engine job starts when the engine code lands, path-filtered on engine, install and release changes. The Apple suite is isolated, authorized and starts at F2. Hosted runners only: **no self-hosted runner runs a public pull request**. |
| Evidence          | The pull request body is generated, and CI checks that its SHA is the head. Merge needs CI green on the exact SHA and the approval on that SHA. The merge is a squash with a summary message; the chain runs head → commit on `main` with its own CI → tag.                                                                  |
| Proof             | Every behavioural fix and every changed acceptance criterion carries a negative proof. `prove <file:line>` reverts the line and requires red; when reverting one line does not reproduce the defect, an injected failure or an equivalent contract test serves. The nightly kernel mutation run is a metric, not a gate.     |
| Secrets           | gitleaks on the tree and the commit range. `0600` files or the environment of the one process that needs them. Never in an argument, log, fixture or error. Redaction before persisting.                                                                                                                                     |
| Machines          | Namespace and owner labels. Ownership proven before stop or remove. A port is checked by a real bind on `127.0.0.1`. No global prune, no `sudo`, never the operator's installation.                                                                                                                                          |
| Engines           | Images by digest; the amd64 and arm64 index is checked; the engine suite runs against the fake, Docker and Apple.                                                                                                                                                                                                            |
| Update            | Staged → health → switch, with the previous version kept and an atomic restore. Patrol owns the gate.                                                                                                                                                                                                                        |
| Restart           | Every phase with a daemon or runtime proves the restart and resume invariants: authentication active, loopback-only bind, zero partial state, zero orphan processes.                                                                                                                                                         |
| Observability     | Durable operational events in the core store. Spans are best effort, with bounded queues and visible drops. `key=value` logs per transition. `doctor` names every provider and the runtime mode.                                                                                                                             |
| Offline           | Works without trace and context. Offline means the CLI, local Git and the state stay available; the model provider is diagnosed apart.                                                                                                                                                                                       |
| Cost              | A token budget per card and round, visible. Harness quota is read from the harness, and an exhausted quota spends no attempt.                                                                                                                                                                                                |
| Public repository | No machine paths and no records with machine data. A machine-path scan runs in CI.                                                                                                                                                                                                                                           |

## Repositories and versioning

- **`patrolworks/patrol`** (this repository, public): one product tag, `vX.Y.Z`.
- **`@patrolworks/contract`:** its own semver, published from this repository.
- **omni, tracepatrol, contextpatrol:** each has its own repository, native API, tags, standalone test, kind adapter
  and contract conformance suite.
- **What is not used:** submodules and synchronized copies of content across repositories.

## What carries over from v0

The archived v0 and the current omni are the sources. [ADR 0001](docs/adr/0001-restart-and-inheritance-map.md) maps
them file by file to port, rewrite or do not bring, each with `path:line` at a pinned commit. Nothing enters a
package without a row in that map, and CI checks it. The v0 failure classes and lessons are the checks in
[docs/standards/](docs/standards/STANDARDS.md).
