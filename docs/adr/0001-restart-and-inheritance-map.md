# ADR 0001: Restart from v0 and omni, and the inheritance map

- **Status:** accepted, 2026-12-13
- **Deciders:** the maintainer; voted by claude, codex, agy and ds

## Context

Patrol v1 restarts in this repository. It has two predecessors, both kept private:

- **v0** (`patrolworks/patrol-v0-archive`): a host with a shell, PostgreSQL, a supervisor, docker and apple engine
  adapters, and the start of a module contract. It shipped tags v0.0.1 to v0.0.4, plus a reviewed 0.0.5 shell pull
  request (PR #24) that was never merged. Its standards, failure classes and lessons are the most tested part of it.
- **omni** (`patrolworks/omnipatrol-v1`): the flow engine. It has rounds of candidates, blind review, deterministic
  selection, harness adapters, a publisher, problems and improvement, and an OpenShell runtime.

The v0 rewrite lost solutions its own predecessor had, and met each again as a defect
([failure class 21](../standards/failure-classes.md)). This repository carries both predecessors over on purpose,
file by file.

## Decision

1. **Patrol is the orchestrator,** with the layers of [ARCHITECTURE.md](../../ARCHITECTURE.md). Most of omni
   becomes Patrol. omni, as an extension, keeps only the OpenShell runtime.
2. **Nothing comes over without a row in the map below** (rule A20). Every tracked file of v0 (the 11 shell files
   changed by PR #24 read at its head) and of omni has a row: source, tests, fixtures, content, schemas, scripts,
   documentation and tooling. A file is placed by what it does, read in the file, at the first phase where that
   behaviour can run, not by its folder or its name:
   - A **port** brings the file whole, so every module it imports is brought in the same phase or earlier. A file
     that imports a module of a later phase, or one not brought, is a `rewrite`.
   - A **rewrite** brings only the path of its phase; its note names the subset of each phase, and the hooks of
     later phases join in their own phase.
   - A test follows the row of the source it proves; a suite that proves several phases is a `rewrite`.

   Each row has:
   - `path:start-end` at a pinned commit;
   - a decision: **port** (bring the behaviour and its tests), **rewrite** (keep the behaviour, write new code) or
     **do not bring**;
   - the destination: a package of this repository, `docs`, `.github` or `root` for repository files, or an
     extension;
   - the phase;
   - a note.
3. **The map is a merge gate.**
   - `scripts/ci/check-inheritance-map.ts` validates every row of the map tables, and fails when a row is malformed,
     when a source appears twice, or when a package or app directory exists without a port or rewrite row naming it
     as its destination. A port or rewrite row must name its phase.
   - New packages with no predecessor are listed under [New packages](#new-packages).
   - Porting a file that has no row means adding the row first, in a reviewed pull request.
   - [The audit](0001-audit.md) records, for every F1 and F2 row and every engine, store, forge, harness and
     memory row, the runtime and the effective imports read in the pinned source.
4. **A ported mechanism keeps the guarantees of its source,** or its row says which it drops. The reviewer checks
   the port against the source (checklist 14).
5. **No code, comment or flag keeps compatibility with v0 or omni** (A16). There is no live dependency on either.

### Pinned commits

| source | commit | note |
| --- | --- | --- |
| v0 | `e7698a9f660f2366d64cd5b87bec89711e2053e1` | `main` at the archive |
| v0 shell | `b6efdb336364ec014993bf90628c4fa725cf0064` | the head of PR #24 (the hardened shell authentication, reviewed, not merged) |
| omni | `e394dc017ab146f91d58cdb1e307d7250fd66415` | `main` at the restart |

## Consequences

- The scope of every phase is bounded by its rows. Growing it means adding rows in review, not negotiating in a
  pull request.
- **The store changes:** SQLite replaces PostgreSQL in the core. The v0 PostgreSQL code is not brought, and its
  lessons stay as failure classes 15 and 22.
- **The v0 shell authentication is ported from the PR #24 head** with its open finding fixed: the post-logout probe
  becomes tri-state.

## New packages

| package | phase | note |
| --- | --- | --- |
| contract | F2 | the external extension interface; the v0 0.0.5 contract criteria are its starting brief |
| content/personas | F1, F2 | the developer persona lands at F1 as new content (canonical digest below); the v0 reviewer persona and the omni plugin `plugins/patrol-workflow` land at F2, as content with its own version |
| content/rubrics | F2 | the one review rubric for the three stages (brief R): the four keys, the 0-4 scale and the canonical digest |
| orchestrator | F1, F2 | new at F1: the local Git forge helper (bare-repo publish under one conditional lease) and the persona bundle digest; the store, board port and reconcile land F1a/F1b onward |

## The map

### v0

| source | decision | destination | phase | note |
| --- | --- | --- | --- | --- |
| `.github/pull_request_template.md:1-27` | rewrite | .github | F0 | this repository's template: rules, classes, Seen red, the Head field, Lesson |
| `.github/workflows/ci.yml:1-145` | rewrite | .github | F0 | this repository's day-one CI |
| `.gitignore:1-10` | rewrite | root | F0 | tooling, written with the first code |
| `.gitleaks.toml:1-20` | port | root | F0 | the extra secret rules: database URLs with credentials, secret-bearing environment assignments, home paths |
| `AGENTS.md:1-50` | rewrite | root | F0 | this repository's AGENTS.md |
| `LICENSE:1-21` | rewrite | root | F0 | MIT, as in v0, with the holder Patrol Works (maintainer's decision, 2026-12-13) |
| `PHASES.md:1-28` | rewrite | root | F0 | this repository's PHASES.md |
| `README.md:1-51` | rewrite | root | F0 | this repository's README, written with the first code |
| `biome.json:1-21` | rewrite | root | F0 | tooling, written with the first code |
| `bun.lock:1-56` | rewrite | root | F0 | tooling, written with the first code |
| `docs/adr/0001-start-from-zero.md:1-63` | do not bring | - | - | superseded by ADR 0001 of this repository |
| `docs/mac-rehearsal.md:1-56` | rewrite | docs | F8 | the Mac rehearsal procedure |
| `docs/parity.md:1-135` | do not bring | - | - | the v0 parity table; this map replaces it |
| `docs/standards/STANDARDS.md:1-305` | rewrite | docs | F0 | adapted into docs/standards |
| `docs/standards/architecture-and-code.md:1-348` | rewrite | docs | F0 | adapted into docs/standards |
| `docs/standards/metrics.md:1-146` | rewrite | docs | F0 | adapted into docs/standards |
| `docs/standards/testing-ci-release.md:1-163` | rewrite | docs | F0 | adapted into docs/standards |
| `examples/patrol.yaml:1-18` | rewrite | platform | F0 | the example configuration of the strict loader |
| `package.json:1-30` | rewrite | root | F0 | tooling, written with the first code |
| `schemas/evidence.schema.json:1-49` | rewrite | platform | F0 | the evidence schema v1: a closed `oneOf` on `kind` (`ci` with `mode: ci`; `run` with `mode: local-trusted`), mode required (O3) |
| `scripts/evidence.ts:1-4` | rewrite | platform | F0 | the `evidence.json` writer, with the runtime mode |
| `scripts/generate-apple-fixtures.ts:1-230` | port | testing | F2 | fixtures by allowlist from synthetic resources (A10) |
| `src/cli.ts:1-317` | rewrite | apps/patrol | F0 | the CLI composition root |
| `src/config.ts:1-254` | rewrite | platform | F0 | the strict loader; only the keys of F1 features; `engine` joins at F2, `deploy`/`required_checks` at F4; no PostgreSQL key (O1, C4) |
| `src/doctor.ts:1-20` | port | platform | F0 | typed health and exit codes from states (A5) |
| `src/engine/apple.ts:1-237` | port | platform | F2 | the apple adapter; the parser fails closed on unknown shapes |
| `src/engine/factory.ts:1-8` | port | platform | F2 | engine selection in the composition root (class 19) |
| `src/engine/runtime.ts:1-321` | port | platform | F2 | the engine port and the docker adapter; abortable spawn with a declared environment |
| `src/evidence.ts:1-129` | rewrite | platform | F0 | the evidence union and its closed validator; `bun` is `Bun.version`; a success needs pass above 0 and fail at 0 (O3, C2) |
| `src/install/install.ts:1-193` | rewrite | platform | F8 | install of the daemon, with the A13 lessons |
| `src/install/supervisor-process.ts:1-209` | port | platform | F8 | persisted supervisor identity (A11) |
| `src/log.ts:1-78` | rewrite | platform | F0 | the fail-closed logger behind the family redaction policy; the marker is the family `[redacted]` (B1) |
| `src/port.ts:1-27` | port | platform | F1 | the free-port check by a real bind on 127.0.0.1 |
| `src/postgres/image-index.ts:1-76` | port | platform | F2 | the amd64 and arm64 image index check, for any image |
| `src/postgres/postgres.ts:1-529` | do not bring | - | - | the core store is SQLite; the lessons stay as classes 15 and 22 |
| `src/secrets.ts:1-162` | rewrite | platform | F0 | the ancestor proof and keyed reads; the PostgreSQL and shell kinds are not brought (A6) |
| `src/shell/manager.ts:1-104` | do not bring | - | - | process management belongs to the supervisor (F8) |
| `src/shell/nav.ts:1-31` | do not bring | - | - | the UI starts from the flow console, not the v0 pages |
| `src/stdio.ts:1-46` | rewrite | platform | F0 | the one output boundary, now taking the sink and the F0 usage text |
| `src/supervisor/clock.ts:1-24` | port | platform | F1 | the injected clock |
| `src/supervisor/entry.ts:1-38` | port | platform | F8 | the supervisor: one teardown, stop budget (A12) |
| `src/supervisor/process.ts:1-102` | port | platform | F1 | the process-group port and its probe, used by local-worktree at F1 and the supervisor at F8 |
| `src/supervisor/supervisor.ts:1-191` | port | platform | F8 | the supervisor: one teardown, stop budget (A12) |
| `src/supervisor/unit.ts:1-27` | port | platform | F1 | the declared PATH and environment of a child, used by local-worktree at F1 and the supervisor at F8 |
| `src/supervisor/writers.ts:1-54` | port | platform | F8 | the supervisor: one teardown, stop budget (A12) |
| `test/cli.test.ts:1-64` | rewrite | apps/patrol | F0 | tests of the CLI composition root |
| `test/config-cli.test.ts:1-271` | rewrite | platform | F0 | tests of the strict configuration; the CLI subset that does not need a store or a shell |
| `test/config.test.ts:1-156` | rewrite | platform | F0 | tests of the strict configuration; `engine` and `ports` are refused (O1) |
| `test/doctor.test.ts:1-24` | port | platform | F0 | tests of the typed doctor |
| `test/engine/apple.test.ts:1-76` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/contract.ts:1-172` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/factory.test.ts:1-21` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/fake.test.ts:1-12` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/fixtures/apple-ls.json:1-32` | port | testing | F2 | allowlisted fixtures from synthetic resources (class 20) |
| `test/engine/fixtures/apple-volume-list.json:1-11` | port | testing | F2 | allowlisted fixtures from synthetic resources (class 20) |
| `test/engine/real.test.ts:1-25` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/spawn.test.ts:1-17` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/evidence.test.ts:1-57` | rewrite | platform | F0 | tests of both evidence kinds and the mode/field negatives (O3) |
| `test/guards.test.ts:1-145` | rewrite | testing | F0 | the code guards over the package roots; the import and swallowed-catch guards are new (O5, issue #6) |
| `test/install/install.test.ts:1-214` | port | platform | F8 | install tests across process boundaries (T3, T4) |
| `test/install/real.test.ts:1-269` | port | platform | F8 | install tests across process boundaries (T3, T4) |
| `test/log-contract.ts:1-110` | rewrite | testing | F0 | the logger contract suite against the family policy and its marker |
| `test/log.test.ts:1-163` | rewrite | platform | F0 | tests of the logger behind the family policy, with the family marker |
| `test/output-boundary.test.ts:1-29` | rewrite | platform | F0 | the output boundary proof over the product source roots (T5) |
| `test/port.test.ts:1-42` | port | platform | F1 | tests of the real-bind port check |
| `test/postgres/fake.test.ts:1-709` | do not bring | - | - | tests of the PostgreSQL install, not brought with it |
| `test/postgres/image-index.test.ts:1-45` | rewrite | platform | F2 | tests of the image index check for any image, without the PostgreSQL module |
| `test/postgres/image-index/real.test.ts:1-9` | rewrite | platform | F2 | tests of the image index check for any image, without the PostgreSQL module |
| `test/postgres/real.test.ts:1-328` | do not bring | - | - | tests of the PostgreSQL install, not brought with it |
| `test/shell/manager.test.ts:1-68` | do not bring | - | - | follows src/shell/manager.ts |
| `test/shell/nav.test.ts:1-29` | do not bring | - | - | follows src/shell/nav.ts |
| `test/supervisor/fake.test.ts:1-151` | port | platform | F8 | supervisor tests: order with barriers (T2), real teardown (T4) |
| `test/supervisor/process-contract.ts:1-19` | port | testing | F1 | the process port contract |
| `test/supervisor/real.test.ts:1-124` | port | platform | F8 | supervisor tests: order with barriers (T2), real teardown (T4) |
| `test/supervisor/unit.test.ts:1-33` | rewrite | platform | F1, F8 | subset at F1: the declared PATH and environment; the launchd and systemd stop timeouts at F8 |
| `test/support/fake-process.ts:1-133` | port | testing | F1 | the fake process group |
| `test/support/fake-runtime.ts:1-95` | port | testing | F2 | the fake engine |
| `tsconfig.json:1-21` | rewrite | root | F0 | tooling, written with the first code |

### v0 shell, at the PR #24 head

| source | decision | destination | phase | note |
| --- | --- | --- | --- | --- |
| `src/shell/commands.ts:1-966` | rewrite | platform | F5 | the doctor login proof by challenge; the post-logout probe made tri-state (class 13) |
| `src/shell/entry.ts:1-85` | rewrite | apps/shell | F5 | the server entry without reusePort, and the allowed hosts; the v0 nav is not brought |
| `src/shell/pg-store.ts:1-137` | rewrite | orchestrator | F5 | on SQLite: the atomic throttle (class 23) and session queries |
| `src/shell/server.ts:1-325` | rewrite | apps/patrol | F1, F5 | subset at F1: the Host allowlist with a strict parse and the exact Origin; the session, CSRF, the user store and the doctor-proof route at F5; the v0 nav is not brought |
| `src/shell/store.ts:1-57` | port | orchestrator | F5 | the user and session store interface |
| `test/shell/commands.test.ts:1-980` | rewrite | platform | F5 | the doctor proof tests, plus a throwing post-logout probe |
| `test/shell/real.test.ts:1-285` | rewrite | orchestrator | F5 | the real-store tests, on SQLite: 20 parallel logins, one count |
| `test/shell/server.test.ts:1-753` | rewrite | apps/patrol | F1, F5 | subset at F1: the Host and Origin tests; the session, CSRF and throttle tests with the fake user store at F5 |
| `test/shell/store-fake.test.ts:1-10` | port | testing | F5 | the store contract against the fake |
| `test/support/fake-user-store.ts:1-85` | port | testing | F5 | the fake user store |
| `test/support/user-store-contract.ts:1-97` | port | testing | F5 | the user store contract, with the parallel-login case |

### omni

Destinations `omni`, `tracepatrol` and `contextpatrol` are extension repositories: the code goes there, not here.

| source | decision | destination | phase | note |
| --- | --- | --- | --- | --- |
| `.agents/skills/patrol-database/SKILL.md:1-134` | do not bring | - | - | omni's development skills; this repository's standards replace them |
| `.agents/skills/patrol-gates/SKILL.md:1-79` | do not bring | - | - | omni's development skills; this repository's standards replace them |
| `.agents/skills/patrol-module/SKILL.md:1-147` | do not bring | - | - | omni's development skills; this repository's standards replace them |
| `.agents/skills/patrol-module/references/new-module.md:1-79` | do not bring | - | - | omni's development skills; this repository's standards replace them |
| `.agents/skills/patrol-operation/SKILL.md:1-136` | do not bring | - | - | omni's development skills; this repository's standards replace them |
| `.agents/skills/patrol-repository/SKILL.md:1-139` | do not bring | - | - | omni's development skills; this repository's standards replace them |
| `.agents/skills/patrol-service/SKILL.md:1-47` | do not bring | - | - | omni's development skills; this repository's standards replace them |
| `.agents/skills/patrol-tests/SKILL.md:1-128` | do not bring | - | - | omni's development skills; this repository's standards replace them |
| `.dockerignore:1-6` | do not bring | - | - | tooling; v0's tooling is the base |
| `.github/CODEOWNERS:1-1` | do not bring | - | - | omni's workflows; this repository's CI is new (F0) |
| `.github/pull_request_template.md:1-9` | do not bring | - | - | omni's workflows; this repository's CI is new (F0) |
| `.github/workflows/ci.yml:1-70` | do not bring | - | - | omni's workflows; this repository's CI is new (F0) |
| `.github/workflows/install-e2e.yml:1-18` | do not bring | - | - | omni's workflows; this repository's CI is new (F0) |
| `.github/workflows/macos.yml:1-46` | do not bring | - | - | omni's workflows; this repository's CI is new (F0) |
| `.github/workflows/plan-context-comparison.yml:1-63` | do not bring | - | - | omni's workflows; this repository's CI is new (F0) |
| `.gitignore:1-17` | do not bring | - | - | tooling; v0's tooling is the base |
| `AGENTS.md:1-37` | do not bring | - | - | omni's agent guide; this repository has its own AGENTS.md |
| `CHANGELOG.md:1-11` | do not bring | - | - | omni's history, kept in the archive |
| `CLAUDE.md:1-1` | do not bring | - | - | omni's agent guide; this repository has its own AGENTS.md |
| `CONTRIBUTING.md:1-22` | do not bring | - | - | omni's process; this repository's standards replace it |
| `README.md:1-273` | do not bring | - | - | omni's readme; this repository writes its own |
| `SPEC.md:1-145` | do not bring | - | - | omni's flow specification; this repository specifies the flow in ARCHITECTURE, ADR 0003 and the kernel tests |
| `apps/api/package.json:1-13` | do not bring | - | - | package manifests are written new with the first code |
| `apps/api/src/server/address.test.ts:1-21` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/address.ts:1-17` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/api/commands.ts:1-106` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/api/index.ts:1-120` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/live.test.ts:1-166` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/live.ts:1-154` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/main.ts:1-22` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/server.test.ts:1-291` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/server.ts:1-158` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/tokens.test.ts:1-31` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/api/src/server/tokens.ts:1-20` | rewrite | apps/patrol | F1, F5 | HTTP/JSON + SSE API on loopback with token, Host allowlist and exact Origin |
| `apps/bridge/package.json:1-15` | do not bring | - | - | package manifests are written new with the first code |
| `apps/bridge/src/main.ts:1-6` | rewrite | apps/patrol | F1 | the daemon composition root |
| `biome.json:1-47` | do not bring | - | - | tooling; v0's tooling is the base |
| `bun.lock:1-119` | do not bring | - | - | tooling; v0's tooling is the base |
| `contract/config/README.md:1-54` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/config.test.ts:1-155` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/config.ts:1-323` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/example.yaml:1-29` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/fixtures/contextpatrol.input.json:1-38` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/fixtures/grant.input.json:1-7` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/fixtures/omnipatrol.input.json:1-54` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/fixtures/pending.jsonl:1-2` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/fixtures/tracepatrol.input.json:1-38` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/invalid.example.yaml:1-10` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/patrol.schema.json:1-196` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/config/version:1-1` | do not bring | - | - | omni's family install configuration; this repository's configuration is the platform loader |
| `contract/database/convention.md:1-13` | do not bring | - | - | the shared PostgreSQL convention; the core is SQLite and extensions keep their own databases |
| `contract/database/convention.test.ts:1-47` | do not bring | - | - | the shared PostgreSQL convention; the core is SQLite and extensions keep their own databases |
| `contract/database/convention.ts:1-78` | do not bring | - | - | the shared PostgreSQL convention; the core is SQLite and extensions keep their own databases |
| `contract/database/migrate.test.ts:1-96` | do not bring | - | - | the shared PostgreSQL convention; the core is SQLite and extensions keep their own databases |
| `contract/database/migrate.ts:1-37` | do not bring | - | - | the shared PostgreSQL convention; the core is SQLite and extensions keep their own databases |
| `contract/database/testing.ts:1-32` | do not bring | - | - | the shared PostgreSQL convention; the core is SQLite and extensions keep their own databases |
| `contract/database/version:1-1` | do not bring | - | - | the shared PostgreSQL convention; the core is SQLite and extensions keep their own databases |
| `contract/module/README.md:1-55` | rewrite | contract | F2 | the manifest doc of ADR 0005; the backend install/health sections are dropped |
| `contract/module/example.json:1-71` | rewrite | contract | F2 | a strict extension manifest (offers/uses); services/health/listen are dropped |
| `contract/module/fakes/consumer/patrol.module.json:1-42` | rewrite | contract | F2 | a consumer fixture manifest (uses, local names, kinds) |
| `contract/module/fakes/fake.ts:1-76` | rewrite | contract | F2 | the fixture/negotiation fake; no backend module |
| `contract/module/fakes/fakes.test.ts:1-56` | rewrite | contract | F2 | the negotiation table over the fixtures |
| `contract/module/fakes/index.ts:1-25` | rewrite | contract | F2 | the fixture exports |
| `contract/module/fakes/provider-scoped/patrol.module.json:1-45` | rewrite | contract | F2 | a scoped provider offer fixture |
| `contract/module/fakes/provider-static/patrol.module.json:1-48` | rewrite | contract | F2 | a static provider offer fixture |
| `contract/module/invalid.example.json:1-26` | rewrite | contract | F2 | the closed-parse refusal fixtures (unknown key, extension id, bad version/kind) |
| `contract/module/manifest.test.ts:1-68` | rewrite | contract | F2 | the closed parse, version and extension-id refusals |
| `contract/module/manifest.ts:1-295` | rewrite | contract | F2 | the closed Zod parser; the backend health/services/listen/database/lifecycle fields are dropped |
| `contract/module/module.schema.json:1-299` | rewrite | contract | F2 | the Zod parser is the schema; the backend JSON schema is dropped with the reason above; the version refusal stays |
| `contract/module/version:1-1` | rewrite | contract | F2 | the contract package semver and the version-refusal test |
| `contract/redact/redact.test.ts:1-367` | rewrite | platform | F0 | the redaction cases; the secret-check cases are gitleaks with the v0 rules |
| `contract/redact/redact.ts:1-235` | port | platform | F0 | the family redaction policy, behind the v0 redacting logger |
| `contract/redact/version:1-1` | port | platform | F0 | the family redaction policy, behind the v0 redacting logger |
| `contract/runtime/README.md:1-92` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `contract/runtime/apple.ts:1-67` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `contract/runtime/docker.ts:1-72` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `contract/runtime/engine.ts:1-141` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `contract/runtime/index.ts:1-37` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `contract/runtime/namespace.test.ts:1-47` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `contract/runtime/runtime.test.ts:1-308` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `contract/runtime/runtime.ts:1-133` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `contract/runtime/version:1-1` | rewrite | platform | F2 | the container engine port v1.1 (namespaces, secrets by env file), merged with v0's src/engine; the newer behaviour wins per case |
| `deployment/host-image/Dockerfile:1-63` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/host-image/agy-auth.sh:1-32` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/host-image/agy-wrap.sh:1-8` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/host-image/codex-auth.sh:1-11` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/host-image/credential-probe.sh:1-13` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/host-image/grok-auth.sh:1-38` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/host-image/grok-wrap.sh:1-8` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/host-image/patrol-run:1-36` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/host-image/policy.yaml:1-36` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/openshell/gateway-server.toml:1-15` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/openshell/profiles/patrol-agy.yaml:1-40` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/openshell/profiles/patrol-claude.yaml:1-18` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/openshell/profiles/patrol-codex.yaml:1-59` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/openshell/profiles/patrol-github.yaml:1-25` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/openshell/profiles/patrol-grok.yaml:1-34` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/openshell/profiles/patrol-ollama.yaml:1-18` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/openshell/profiles/patrol-opencode-go.yaml:1-18` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/service/run.sh:1-102` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `deployment/versions.lock.yaml:1-20` | do not bring | omni | F6 | the sandbox image, profiles and gateway belong to the runtime extension |
| `docs/acceptance.md:1-58` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0001-bridge-runs-on-the-host.md:1-5` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0003-english-and-wire-names.md:1-9` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0004-adapters-in-host.md:1-8` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0005-own-board.md:1-14` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0006-repository-backends.md:1-19` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0009-local-first-v1.md:1-31` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0010-personas-as-open-format-plugins.md:1-37` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0011-improve-proposals.md:1-26` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0012-several-workflows.md:1-27` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/0013-state-lives-in-postgres.md:1-16` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/adr/README.md:1-16` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/api.md:1-48` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/architecture.md:1-302` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/contract.md:1-16` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/correlation.md:1-24` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/memory.md:1-39` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/openshell.md:1-71` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/operations.md:1-136` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/personas.md:1-106` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/plan-context-comparison.md:1-48` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/security.md:1-83` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `docs/tracepatrol-contract.md:1-201` | do not bring | - | - | omni's documentation, kept in patrol-knowledge; its decisions are in ARCHITECTURE and the ADRs |
| `omnipatrol.example.yaml:1-183` | do not bring | - | - | v0's example configuration is the base |
| `package.json:1-35` | do not bring | - | - | tooling; v0's tooling is the base |
| `packages/config/package.json:1-18` | do not bring | - | - | package manifests are written new with the first code |
| `packages/config/src/config-path.test.ts:1-44` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/config-path.ts:1-33` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/configure.ts:1-248` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/contexts.test.ts:1-48` | rewrite | platform | F7 | context types per candidate and reviewer |
| `packages/config/src/database.test.ts:1-35` | do not bring | - | - | PostgreSQL URL configuration; the core store is SQLite |
| `packages/config/src/database.ts:1-28` | do not bring | - | - | PostgreSQL URL configuration; the core store is SQLite |
| `packages/config/src/index.ts:1-31` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/integrations.test.ts:1-93` | rewrite | platform | F1, F7 | subset at F1: unknown integration keys refused and a configuration with none; the trace and context sections at F7 |
| `packages/config/src/integrations.ts:1-39` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/load.test.ts:1-302` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/load.ts:1-443` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/project.test.ts:1-49` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/repos.test.ts:1-49` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/versions.test.ts:1-49` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/versions.ts:1-49` | rewrite | platform | F1 | strict configuration on the v0 loader (duplicate and unknown keys refused) |
| `packages/config/src/workflows.ts:1-323` | do not bring | - | - | the stage and round keys are not configuration in v1: the flow is fixed by ADR 0003, the handoff and the review attempt limit are the kernel's `Rules` argument (`packages/kernel/src/workflow.ts`, row 530), and the only configuration is `patrol.yaml` (row 108) |
| `packages/host/package.json:1-20` | do not bring | - | - | package manifests are written new with the first code |
| `packages/host/src/cli-board.ts:1-102` | rewrite | apps/patrol | F1 | the CLI over the API |
| `packages/host/src/cli-doctor.ts:1-224` | rewrite | apps/patrol | F1 | the CLI over the API |
| `packages/host/src/cli-show.ts:1-86` | rewrite | apps/patrol | F1 | the CLI over the API |
| `packages/host/src/cli-stats.ts:1-158` | rewrite | apps/patrol | F5, F7 | subset at F5: the stats reports beside the UI metrics; the memory and skills reports at F7 |
| `packages/host/src/cli.ts:1-524` | rewrite | apps/patrol | F1 | the CLI over the API |
| `packages/host/src/contextpatrol/client.ts:1-158` | do not bring | contextpatrol | F7 | becomes the context kind adapter in the extension's repository |
| `packages/host/src/contextpatrol/contract/README.md:1-49` | do not bring | contextpatrol | F7 | the context read API contract, in the extension's repository |
| `packages/host/src/contextpatrol/contract/example.json:1-57` | do not bring | contextpatrol | F7 | the context read API contract, in the extension's repository |
| `packages/host/src/contextpatrol/contract/protocol.test.ts:1-33` | do not bring | contextpatrol | F7 | the context read API contract, in the extension's repository |
| `packages/host/src/contextpatrol/contract/protocol.ts:1-175` | do not bring | contextpatrol | F7 | the context read API contract, in the extension's repository |
| `packages/host/src/contextpatrol/contract/read-api.example.json:1-29` | do not bring | contextpatrol | F7 | the context read API contract, in the extension's repository |
| `packages/host/src/contextpatrol/contract/read-api.md:1-20` | do not bring | contextpatrol | F7 | the context read API contract, in the extension's repository |
| `packages/host/src/contextpatrol/contract/read-api.test.ts:1-14` | do not bring | contextpatrol | F7 | the context read API contract, in the extension's repository |
| `packages/host/src/contextpatrol/contract/version:1-1` | do not bring | contextpatrol | F7 | the context read API contract, in the extension's repository |
| `packages/host/src/fitness.test.ts:1-23` | rewrite | testing | F0 | the 600-line limit over the product roots; the import-direction guard is new code at F0 (O5, O5b) |
| `packages/host/src/forge/forgejo/client.test.ts:1-95` | do not bring | - | - | no consumer; reconsidered with a brief |
| `packages/host/src/forge/forgejo/client.ts:1-367` | do not bring | - | - | no consumer; reconsidered with a brief |
| `packages/host/src/forge/github/client.test.ts:1-251` | rewrite | orchestrator | F4 | the GitHub client tests, without the Project mirror cases |
| `packages/host/src/forge/github/client.ts:1-398` | port | orchestrator | F4 | the real forge |
| `packages/host/src/forge/github/errors.ts:1-33` | rewrite | orchestrator | F1, F4 | subset at F1: the forge error classes, shared with the local forge; the GitHub columns, labels and API constants at F4 |
| `packages/host/src/forge/github/graphql.ts:1-38` | port | orchestrator | F4 | the real forge |
| `packages/host/src/forge/github/http.ts:1-134` | port | orchestrator | F4 | the real forge |
| `packages/host/src/forge/github/project.ts:1-196` | do not bring | - | - | the GitHub Project mirror; reconsidered after F5 |
| `packages/host/src/forge/local/code.ts:1-211` | port | orchestrator | F1 | the local Git forge of the vertical slice |
| `packages/host/src/forge/open.ts:1-213` | rewrite | orchestrator | F1, F4 | subset at F1: opening the local forge; GitHub repositories and their secrets at F4; Forgejo not brought (no consumer) |
| `packages/host/src/forge/ports.ts:1-135` | port | orchestrator | F1 | the forge ports |
| `packages/host/src/git/fetch-commits.test.ts:1-54` | port | orchestrator | F1, F4 | publisher: candidate branches and the single PR |
| `packages/host/src/git/fetch-commits.ts:1-104` | port | orchestrator | F1, F4 | publisher: candidate branches and the single PR |
| `packages/host/src/git/instructions.ts:1-32` | port | orchestrator | F1, F4 | publisher: candidate branches and the single PR |
| `packages/host/src/git/publisher.ts:1-478` | rewrite | orchestrator | F1, F4 | subset at F1: candidate branches pushed to the local forge; the pull request publisher at F4; the context protocol import dropped |
| `packages/host/src/harness/agy/index.ts:1-155` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/claude/cache.test.ts:1-14` | port | orchestrator | F1 | the first real harness adapter (the one real local run of F1) |
| `packages/host/src/harness/claude/index.ts:1-130` | rewrite | orchestrator | F1, F3 | subset at F1: the Claude adapter's turn and events; quota detection at F3 |
| `packages/host/src/harness/codex/index.ts:1-136` | port | orchestrator | F3 | the second real harness adapter |
| `packages/host/src/harness/disabled.ts:1-51` | port | orchestrator | F1 | the disabled harness |
| `packages/host/src/harness/fixtures/agy.jsonl:1-6` | port | orchestrator | F3 | recorded events of the other harnesses |
| `packages/host/src/harness/fixtures/claude.jsonl:1-6` | port | orchestrator | F1 | recorded events of the first harness |
| `packages/host/src/harness/fixtures/codex-quota.jsonl:1-9` | port | orchestrator | F3 | recorded events of the other harnesses |
| `packages/host/src/harness/fixtures/codex.jsonl:1-12` | port | orchestrator | F3 | recorded events of the other harnesses |
| `packages/host/src/harness/fixtures/grok.jsonl:1-5` | port | orchestrator | F3 | recorded events of the other harnesses |
| `packages/host/src/harness/fixtures/opencode.jsonl:1-5` | port | orchestrator | F3 | recorded events of the other harnesses |
| `packages/host/src/harness/fixtures/pi.jsonl:1-52` | port | orchestrator | F3 | recorded events of the other harnesses |
| `packages/host/src/harness/grok/index.ts:1-126` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/harness.test.ts:1-587` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/index.ts:1-28` | rewrite | orchestrator | F1, F3 | subset at F1: the registry with Claude and the disabled harness; the other adapters and quota at F3 |
| `packages/host/src/harness/opencode/index.ts:1-108` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/pi/index.ts:1-131` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/quota.ts:1-69` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/tools.ts:1-51` | port | orchestrator | F1 | harness tool lists |
| `packages/host/src/harness/types.ts:1-90` | port | orchestrator | F1 | harness adapter types |
| `packages/host/src/improve/gate.ts:1-116` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/inputs.ts:1-148` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/publish.ts:1-86` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/result.ts:1-47` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/run.ts:1-272` | rewrite | orchestrator | F2, F3 | the improvement run; the trace hook joins at F7 |
| `packages/host/src/improve/runs.ts:1-121` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/trigger.ts:1-48` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/index.ts:1-136` | rewrite | apps/patrol | F1 | composition root |
| `packages/host/src/live/github.live.test.ts:1-125` | rewrite | orchestrator | F4 | the live GitHub round trip, without the Project mirror cases |
| `packages/host/src/live/harness.live.test.ts:1-71` | rewrite | orchestrator | F6 | a live harness turn in OpenShell, through runtime/v1 (omni) instead of the in-tree runtime. The F1 live proof is new: one real Claude turn in local-worktree, with no Docker or OpenShell module on its import path (PHASES F1) |
| `packages/host/src/live/openshell.live.test.ts:1-88` | do not bring | omni | F6 | the runtime's own live test, in omni's repository with the runtime |
| `packages/host/src/live/support.ts:1-31` | port | orchestrator | F1 | live read of a turn |
| `packages/host/src/log.test.ts:1-142` | rewrite | platform | F0 | replaced by the v0 redacting logger; callers keep the Logger interface, and the telemetry record joins at F7 |
| `packages/host/src/log.ts:1-124` | rewrite | platform | F0 | replaced by the v0 redacting logger; callers keep the Logger interface, and the telemetry record joins at F7 |
| `packages/host/src/maintenance.ts:1-35` | rewrite | platform | F8 | operation |
| `packages/host/src/observe.ts:1-79` | rewrite | orchestrator | F1, F7 | subset at F1: the logger wiring and durable operational events; the telemetry exporter and the memory client at F7 |
| `packages/host/src/openshell/follow.test.ts:1-19` | do not bring | omni | F6 | the OpenShell runtime moves to omni behind `runtime/v1` |
| `packages/host/src/openshell/follow.ts:1-52` | do not bring | omni | F6 | the OpenShell runtime moves to omni behind `runtime/v1` |
| `packages/host/src/openshell/open.ts:1-15` | do not bring | omni | F6 | the OpenShell runtime moves to omni behind `runtime/v1` |
| `packages/host/src/openshell/runtime.test.ts:1-66` | do not bring | omni | F6 | the OpenShell runtime moves to omni behind `runtime/v1` |
| `packages/host/src/openshell/runtime.ts:1-370` | do not bring | omni | F6 | the OpenShell runtime moves to omni behind `runtime/v1` |
| `packages/host/src/plugin/frontmatter.ts:1-10` | port | orchestrator | F2 | persona and plugin loader and validator; digest with the canonicalization rule |
| `packages/host/src/plugin/identity.ts:1-52` | port | orchestrator | F2 | persona and plugin loader and validator; digest with the canonicalization rule |
| `packages/host/src/plugin/index.ts:1-106` | port | orchestrator | F2 | persona and plugin loader and validator; digest with the canonicalization rule |
| `packages/host/src/plugin/load.ts:1-121` | port | orchestrator | F2 | persona and plugin loader and validator; digest with the canonicalization rule |
| `packages/host/src/plugin/skills-used.ts:1-17` | port | orchestrator | F2 | persona and plugin loader and validator; digest with the canonicalization rule |
| `packages/host/src/plugin/task.test.ts:1-43` | port | orchestrator | F2 | persona and plugin loader and validator; digest with the canonicalization rule |
| `packages/host/src/plugin/task.ts:1-79` | port | orchestrator | F2 | persona and plugin loader and validator; digest with the canonicalization rule |
| `packages/host/src/plugin/validate.ts:1-47` | port | orchestrator | F2 | persona and plugin loader and validator; digest with the canonicalization rule |
| `packages/host/src/reconcile/board.ts:1-213` | rewrite | orchestrator | F1, F7 | subset at F1: card start, snapshot and cancel; the CI memory hook at F7 |
| `packages/host/src/reconcile/build-quota.ts:1-90` | port | orchestrator | F3 | quota across a candidate and its siblings |
| `packages/host/src/reconcile/ci-memory.ts:1-107` | do not bring | tracepatrol | F7 | memory input belongs to the trace extension adapter |
| `packages/host/src/reconcile/commands.ts:1-43` | rewrite | orchestrator | F1, F2, F3 | subset at F1: the local commands; the improvement trigger at F2, F3 |
| `packages/host/src/reconcile/context.test.ts:1-35` | rewrite | orchestrator | F1, F2, F4, F7 | subset at F1: the loop's shared context (the bridge type, size limits, work, the execution log), not the context kind; the persona, review, improvement, trace and context hooks join at F2, F4 and F7 |
| `packages/host/src/reconcile/context.ts:1-330` | rewrite | orchestrator | F1, F2, F4, F7 | subset at F1: the loop's shared context (the bridge type, size limits, work, the execution log), not the context kind; the persona, review, improvement, trace and context hooks join at F2, F4 and F7 |
| `packages/host/src/reconcile/deploy.ts:1-151` | port | orchestrator | F4 | authorized deploy |
| `packages/host/src/reconcile/discover.ts:1-134` | port | orchestrator | F4 | commands discovered in GitHub comments |
| `packages/host/src/reconcile/events.ts:1-157` | rewrite | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/handoff.ts:1-84` | rewrite | orchestrator | F1, F2, F3, F7 | subset at F1: the stage handoff with one candidate; persona bundles at F2, the handoff of every slot at F3, plan context at F7 |
| `packages/host/src/reconcile/loop.ts:1-215` | rewrite | orchestrator | F1, F2, F3, F4, F7, F8 | subset at F1: the loop over cards with one candidate on the local forge; improvement (F2, F3), review, deploy and discovery (F4), memory and context (F7) and maintenance (F8) join in their phases; the mirror is not brought |
| `packages/host/src/reconcile/memory-input.ts:1-85` | do not bring | tracepatrol | F7 | memory input belongs to the trace extension adapter |
| `packages/host/src/reconcile/mirror.ts:1-93` | do not bring | - | - | the GitHub Project mirror; reconsidered after F5 |
| `packages/host/src/reconcile/operator.ts:1-224` | rewrite | orchestrator | F1, F4 | subset at F1: operator commands from the CLI; deploy, fix and pull request review at F4 |
| `packages/host/src/reconcile/outbox.ts:1-412` | rewrite | orchestrator | F1, F2, F7 | subset at F1: the ordered outbox and its retries; persona data at F2; the telemetry operations at F7 |
| `packages/host/src/reconcile/ports.ts:1-66` | rewrite | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/repo-instructions.ts:1-38` | rewrite | orchestrator | F1, F7 | subset at F1: repository instructions in the task; plan context pinning at F7 |
| `packages/host/src/reconcile/requests.ts:1-103` | rewrite | orchestrator | F1, F2, F3 | subset at F1: machine requests applied once; improvement runs at F2, F3 |
| `packages/host/src/reconcile/round.ts:1-402` | rewrite | orchestrator | F1, F2, F3, F7 | subset at F1: a round with one candidate; personas at F2, quota and N candidates at F3, memory input at F7 |
| `packages/host/src/reconcile/selection.ts:1-351` | rewrite | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/step-context.ts:1-132` | rewrite | orchestrator | F7 | typed context per step, through the context kind |
| `packages/host/src/reconcile/timing.ts:1-50` | rewrite | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/trace.ts:1-145` | port | orchestrator | F1 | Markdown traces of rounds and decisions; worker text sanitized so it cannot forge markers (not telemetry); deferred to F1d (issue #37) |
| `packages/host/src/reconcile/turn.ts:1-538` | rewrite | orchestrator | F1, F2 | subset at F1: a turn with the default prompt; persona bundles at F2 |
| `packages/host/src/review/codex-github.test.ts:1-109` | port | orchestrator | F4 | pull request review and fix |
| `packages/host/src/review/codex-github.ts:1-67` | port | orchestrator | F4 | pull request review and fix |
| `packages/host/src/review/fix.ts:1-104` | port | orchestrator | F4 | pull request review and fix |
| `packages/host/src/review/ocr-render.test.ts:1-32` | do not bring | - | - | open-code-review integration; reconsidered at F4 with a brief |
| `packages/host/src/review/ocr-render.ts:1-186` | do not bring | - | - | open-code-review integration; reconsidered at F4 with a brief |
| `packages/host/src/review/ocr-run.test.ts:1-86` | do not bring | - | - | open-code-review integration; reconsidered at F4 with a brief |
| `packages/host/src/review/ocr-run.ts:1-231` | do not bring | - | - | open-code-review integration; reconsidered at F4 with a brief |
| `packages/host/src/review/open-code-review.ts:1-206` | do not bring | - | - | open-code-review integration; reconsidered at F4 with a brief |
| `packages/host/src/review/port.ts:1-31` | port | orchestrator | F4 | pull request review and fix |
| `packages/host/src/review/pull-reviews.ts:1-89` | port | orchestrator | F4 | pull request review and fix |
| `packages/host/src/runtime/disabled.ts:1-68` | port | orchestrator | F1 | the runtime port |
| `packages/host/src/runtime/types.ts:1-76` | port | orchestrator | F1 | the runtime port |
| `packages/host/src/setup/github-app.test.ts:1-131` | port | platform | F4 | GitHub App setup |
| `packages/host/src/setup/github-app.ts:1-234` | port | platform | F4 | GitHub App setup |
| `packages/host/src/stats-memory.ts:1-130` | port | orchestrator | F5 | metrics for the UI |
| `packages/host/src/stats-skills.ts:1-68` | port | orchestrator | F5 | metrics for the UI |
| `packages/host/src/stats.ts:1-255` | port | orchestrator | F5 | metrics for the UI |
| `packages/host/src/store/board.ts:1-326` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/build-quota.ts:1-104` | rewrite | orchestrator | F3 | quota rows, on SQLite |
| `packages/host/src/store/columns.ts:1-42` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/context.ts:1-17` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/db.ts:1-86` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/deploys.ts:1-96` | rewrite | orchestrator | F4 | deploy requests, on SQLite |
| `packages/host/src/store/fields.ts:1-31` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/flow.ts:1-430` | rewrite | orchestrator | F1, F7 | subset at F1: reservations, transitions and receipts, one transaction each, on SQLite; the telemetry export marks at F7 |
| `packages/host/src/store/improve.ts:1-146` | rewrite | orchestrator | F2, F3 | improvement proposals, on SQLite: the stub at F2, the full loop at F3 |
| `packages/host/src/store/lock.ts:1-25` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/mappers.ts:1-30` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/meta.ts:1-29` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/migrate-cli.ts:1-21` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/migrate.ts:1-19` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/migrations/0001_init.sql:1-394` | rewrite | orchestrator | F1 | the schema, restarted at migration 0001 on SQLite |
| `packages/host/src/store/native-issues.ts:1-136` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/plan-context.ts:1-69` | rewrite | orchestrator | F7 | pinned plan context, on SQLite |
| `packages/host/src/store/pull-reviews.ts:1-115` | rewrite | orchestrator | F4 | pull request review rows, on SQLite |
| `packages/host/src/store/readonly.test.ts:1-124` | rewrite | orchestrator | F1 | a read-only connection: Postgres refused writes by role; on SQLite a read-only handle, with the same refusal proven |
| `packages/host/src/store/readonly.ts:1-42` | rewrite | orchestrator | F1 | a read-only connection: Postgres refused writes by role; on SQLite a read-only handle, with the same refusal proven |
| `packages/host/src/store/request-writer.ts:1-44` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/requests.ts:1-26` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/rows.ts:1-435` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/sql.ts:1-17` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/store.test.ts:1-515` | rewrite | orchestrator | F1, F3, F7 | subset at F1: reservations, accept, transitions, outbox, lock, read-only, migrations and instance identity, on SQLite; the quota case at F3; the metrics export mark at F7 |
| `packages/host/src/store/store.ts:1-600` | rewrite | orchestrator | F1 | SQLite single writer, schema restarted at migration 0001 |
| `packages/host/src/store/view-queries.ts:1-160` | rewrite | orchestrator | F5 | read-only queries behind the console card view |
| `packages/host/src/tracepatrol/destinations.test.ts:1-162` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/destinations.ts:1-83` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/evaluations.ts:1-70` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/exporter.test.ts:1-854` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/exporter.ts:1-335` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/live.test.ts:1-156` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/mcp.test.ts:1-308` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/mcp.ts:1-270` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/memory-records.ts:1-95` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/metrics.test.ts:1-230` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/metrics.ts:1-216` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/neutrality.test.ts:1-85` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/open.ts:1-79` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/otlp.ts:1-85` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/provider.test.ts:1-22` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/provider.ts:1-19` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/redact.ts:1-5` | rewrite | platform | F0 | a re-export of the family redaction; callers import the platform redaction |
| `packages/host/src/tracepatrol/scope.test.ts:1-34` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/scope.ts:1-19` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/session.test.ts:1-98` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/session.ts:1-8` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/traces.ts:1-404` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/tracepatrol/types.ts:1-112` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
| `packages/host/src/view/card.test.ts:1-661` | rewrite | apps/shell | F5 | the UI projections |
| `packages/host/src/view/card.ts:1-272` | rewrite | apps/shell | F5 | the UI projections |
| `packages/host/src/view/deploy.test.ts:1-33` | rewrite | apps/shell | F5 | the UI projections |
| `packages/host/src/view/deploy.ts:1-21` | rewrite | apps/shell | F5 | the UI projections |
| `packages/host/src/view/proposals.ts:1-30` | rewrite | apps/shell | F5 | the UI projections |
| `packages/host/src/view/types.ts:1-135` | rewrite | apps/shell | F5 | the UI projections |
| `packages/host/src/view/verdict.test.ts:1-385` | rewrite | apps/shell | F5 | the UI projections |
| `packages/host/src/view/verdict.ts:1-97` | rewrite | apps/shell | F5 | the UI projections |
| `packages/host/src/view/workflows.test.ts:1-237` | rewrite | apps/shell | F5 | the UI projections |
| `packages/kernel/package.json:1-17` | do not bring | - | - | package manifests are written new with the first code |
| `packages/kernel/src/commands.test.ts:1-181` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/commands.ts:1-117` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/contracts.test.ts:1-319` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/contracts.ts:1-462` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/fitness.test.ts:1-23` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/gates.ts:1-124` | rewrite | kernel | F1, F3 | subset at F1: the spec and plan gates with fixed limits; the rubric-driven floors at F3 |
| `packages/kernel/src/index.ts:1-89` | rewrite | kernel | F1 | the barrel exports only what each phase has brought |
| `packages/kernel/src/problems.test.ts:1-34` | port | kernel | F2 | problems with a structured class and cause |
| `packages/kernel/src/problems.ts:1-69` | port | kernel | F2 | problems with a structured class and cause |
| `packages/kernel/src/rounds.test.ts:1-129` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/rounds.ts:1-156` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/rubrics.ts:1-84` | port | kernel | F3 | rubrics, intact |
| `packages/kernel/src/scheduler.test.ts:1-23` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/scheduler.ts:1-30` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/schemas-cli.ts:1-11` | rewrite | root | F1 | the writer is root tooling (`scripts/kernel-schemas.ts`); the kernel keeps the pure JSON generator |
| `packages/kernel/src/schemas.test.ts:1-12` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/schemas.ts:1-16` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/scoring.test.ts:1-260` | port | kernel | F3 | deterministic selection, intact |
| `packages/kernel/src/scoring.ts:1-147` | port | kernel | F3 | deterministic selection, intact |
| `packages/kernel/src/workflow.test.ts:1-93` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/workflow.ts:1-77` | port | kernel | F1 | the pure flow |
| `packages/testing/contract/agent-claude.json:1-211` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/agent-codex.json:1-193` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/agent-improve.json:1-187` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/agent-opencode.json:1-199` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/agent-pi.json:1-187` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/evaluation.json:1-73` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/exception.json:1-99` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/memory.json:1-122` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/metrics.json:1-395` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/tool.json:1-97` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/version:1-1` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/contract/workflow.json:1-110` | port | testing | F7 | the telemetry contract fixtures per harness |
| `packages/testing/fixtures/suite/java-lib/src/main/java/lib/Counter.java:1-9` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/java-lib/src/main/java/lib/Report.java:1-9` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/py-api/app/handler.py:1-6` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/py-api/app/store.py:1-5` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/ts-web/package.json:1-5` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/ts-web/src/page.ts:1-6` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/ts-web/src/store.ts:1-4` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/package.json:1-12` | do not bring | - | - | package manifests are written new with the first code |
| `packages/testing/src/accounts.test.ts:1-38` | port | testing | F4 | GitHub App accounts per owner and their secrets |
| `packages/testing/src/build-quota.test.ts:1-305` | port | testing | F3 | quota closing one slot while a sibling continues |
| `packages/testing/src/build.test.ts:1-260` | port | testing | F4 | pull request checks: pending, green, red rework, timeout |
| `packages/testing/src/candidates.test.ts:1-381` | port | testing | F3 | candidate scoring and tie-breaks |
| `packages/testing/src/ci-plan-context.ts:1-179` | do not bring | contextpatrol | F7 | context A/B tooling |
| `packages/testing/src/ci-runners.test.ts:1-26` | do not bring | - | - | guards omni's own self-hosted runner workflows |
| `packages/testing/src/cli-show.test.ts:1-338` | port | testing | F1 | the CLI show of a card, control characters neutralized |
| `packages/testing/src/cli.test.ts:1-865` | rewrite | testing | F1, F7 | subset at F1: the CLI cases (one pass, configuration and lock exit codes) without the memory fake; the memory cases at F7 |
| `packages/testing/src/compare-plan-context.ts:1-306` | do not bring | contextpatrol | F7 | context A/B tooling |
| `packages/testing/src/context-client.test.ts:1-101` | rewrite | testing | F7 | the context client cases, through the context kind of the contract; the in-tree client stays out |
| `packages/testing/src/contract.test.ts:1-30` | port | testing | F7 | the telemetry signal contract |
| `packages/testing/src/contract.ts:1-72` | port | testing | F7 | the telemetry signal contract |
| `packages/testing/src/crash.test.ts:1-141` | rewrite | testing | F1, F3 | subset at F1: an ambiguous create adopted and the outbox retried in order after a crash; the saved quota closure case at F3 |
| `packages/testing/src/db.ts:1-66` | rewrite | testing | F1 | rewritten for SQLite: one disposable, migrated database file per test; the disposable PostgreSQL helper is not brought |
| `packages/testing/src/deploy.test.ts:1-287` | port | testing | F4 | the authorized deploy command |
| `packages/testing/src/deployment.test.ts:1-417` | do not bring | omni | - | the sandbox image pins belong to the runtime extension |
| `packages/testing/src/deploys-store.test.ts:1-79` | port | testing | F4 | the deploy request store |
| `packages/testing/src/discover.test.ts:1-96` | port | testing | F4 | commands discovered in GitHub comments |
| `packages/testing/src/fakes/github.ts:1-405` | port | testing | F4 | the fake GitHub forge |
| `packages/testing/src/fakes/memory.ts:1-39` | port | testing | F7 | the fake memory kind |
| `packages/testing/src/fakes/publisher.ts:1-99` | port | testing | F4 | the fake pull request publisher |
| `packages/testing/src/fakes/runtime.ts:1-486` | port | testing | F1 | the fake runtime |
| `packages/testing/src/family.test.ts:1-133` | do not bring | - | - | omni's module family packaging |
| `packages/testing/src/fitness.test.ts:1-89` | rewrite | testing | F1 | subset at F1: the file line limit; the secret check is gitleaks with the v0 rules |
| `packages/testing/src/fix.test.ts:1-263` | port | testing | F4 | the fix command fed by pull request review comments |
| `packages/testing/src/flow.test.ts:1-623` | rewrite | testing | F1, F4 | subset at F1: the local flow to a branch, transitions logged, sandboxes removed; the ready pull request at F4 |
| `packages/testing/src/forge-contract.test.ts:1-262` | rewrite | testing | F1, F4 | subset at F1: the forge contract on the local backend and the fake forge, fetchCommits on the local backend and the refusal of a partial commit id; the GitHub fetchCommits case at F4; the Forgejo case not brought (no consumer) |
| `packages/testing/src/handoff.test.ts:1-140` | rewrite | testing | F1, F3 | subset at F1: the stage handoff with one candidate; every slot sharing one handoff at F3 |
| `packages/testing/src/impact.test.ts:1-231` | rewrite | testing | F7 | codebase impact context, through the context kind of the contract |
| `packages/testing/src/improve-discard.test.ts:1-192` | port | testing | F4 | discarding a proposal closes its remote issue |
| `packages/testing/src/improve-gate.test.ts:1-412` | rewrite | testing | F2 | the improvement evidence gate in a real checkout; the stats import replaced |
| `packages/testing/src/improve-run.test.ts:1-247` | port | testing | F2 | the improvement run: persona, inputs, read-only turn |
| `packages/testing/src/improve-runs.test.ts:1-164` | port | testing | F4 | the improve command from comments, with write permission |
| `packages/testing/src/intervention.test.ts:1-345` | rewrite | testing | F1, F4 | subset at F1: interventions on the local forge; the GitHub fake cases at F4 |
| `packages/testing/src/keys.test.ts:1-17` | port | testing | F1 | key handling |
| `packages/testing/src/lessons.test.ts:1-143` | rewrite | testing | F7 | memory records from findings, through the memory kind of the contract |
| `packages/testing/src/manifest.test.ts:1-93` | port | testing | F2 | the module manifest against the contract |
| `packages/testing/src/memory-input.test.ts:1-178` | rewrite | testing | F7 | memory input per attempt, through the memory kind of the contract |
| `packages/testing/src/memory.test.ts:1-157` | port | testing | F7 | memory for producers, never reviewers |
| `packages/testing/src/mirror.test.ts:1-163` | do not bring | - | - | the GitHub Project mirror; reconsidered after F5 |
| `packages/testing/src/native-issues.test.ts:1-193` | rewrite | testing | F1, F4 | subset at F1: native issues on the local forge; the GitHub client case at F4 |
| `packages/testing/src/neutral.test.ts:1-36` | port | testing | F2 | default rubrics and personas name no stack |
| `packages/testing/src/no-integrations.test.ts:1-46` | port | testing | F1 | Patrol with no integration runs a card to Done |
| `packages/testing/src/no-legacy.test.ts:1-71` | port | testing | F1 | the no-legacy guard |
| `packages/testing/src/one-candidate.test.ts:1-126` | rewrite | testing | F1, F3 | subset at F1: slot A only, one winner, review rework and limit; the quota hold at F3 |
| `packages/testing/src/operator.test.ts:1-102` | rewrite | testing | F1, F5 | subset at F1: one command path for comments and the CLI; the console path at F5 |
| `packages/testing/src/plan-context.test.ts:1-468` | rewrite | testing | F7 | plan context pinning, through the context kind of the contract |
| `packages/testing/src/plugin-task.test.ts:1-112` | port | testing | F2 | persona bundles staged into the task |
| `packages/testing/src/plugin.test.ts:1-234` | port | testing | F2 | plugin loading and persona hashes |
| `packages/testing/src/proposals-view.test.ts:1-35` | port | testing | F5 | the proposals view |
| `packages/testing/src/publish.test.ts:1-303` | rewrite | testing | F1, F4 | subset at F1: candidate branches pushed to the local forge, idempotent after a crash; the GitHub publisher at F4 |
| `packages/testing/src/pull-review.test.ts:1-367` | rewrite | testing | F4 | pull request review requests per provider and SHA, without the open-code-review provider |
| `packages/testing/src/quota.test.ts:1-227` | port | testing | F3 | quota fallback across reviewer profiles |
| `packages/testing/src/repo-instructions.test.ts:1-143` | rewrite | testing | F1, F2 | subset at F1: repository instructions in the task; persona plugins at F2 |
| `packages/testing/src/repos.test.ts:1-13` | port | testing | F1 | repository resolution of a card |
| `packages/testing/src/requests.test.ts:1-82` | port | testing | F1 | machine requests applied once, also after a bridge outage |
| `packages/testing/src/skills.test.ts:1-23` | port | testing | F2 | persona skills |
| `packages/testing/src/stats.test.ts:1-145` | port | testing | F5 | metrics for the UI, from pull request outcomes |
| `packages/testing/src/suite.integration.test.ts:1-121` | rewrite | testing | F7 | the context suite on sample repositories, through the context kind of the contract |
| `packages/testing/src/telemetry.test.ts:1-250` | port | testing | F7 | telemetry spans per harness |
| `packages/testing/src/typed-context.test.ts:1-247` | rewrite | testing | F7 | typed contexts per stage, through the context kind of the contract |
| `packages/testing/src/workflows.test.ts:1-337` | port | testing | F3 | several workflows and shared limits across cards |
| `packages/testing/src/world.ts:1-352` | rewrite | testing | F1, F4, F7 | subset at F1: the local world on SQLite with the fake runtime and the local forge; the GitHub fake and the publisher at F4, memory and context at F7; the PostgreSQL helper is not brought |
| `patrol.lock.json:1-7` | rewrite | platform | F1 | the pinned harness versions, read with the configuration |
| `patrol.module.json:1-80` | do not bring | omni | - | omni's own module manifest, in its repository |
| `plugins/patrol-workflow/agents/analyst/AGENTS.md:1-26` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/agents/architect/AGENTS.md:1-27` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/agents/architecture-reviewer/AGENTS.md:1-35` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/agents/code-reviewer/AGENTS.md:1-35` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/agents/developer/AGENTS.md:1-30` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/agents/scout/AGENTS.md:1-41` | port | content/personas | F2 | the scout persona of the improvement card |
| `plugins/patrol-workflow/agents/spec-reviewer/AGENTS.md:1-35` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/plugin.json:1-35` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/architecture-review/SKILL.md:1-16` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/code-review/SKILL.md:1-16` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/evidence/SKILL.md:1-18` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/implementation/SKILL.md:1-23` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/improvement-triage/SKILL.md:1-16` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/planning/SKILL.md:1-17` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/repository-conventions/SKILL.md:1-34` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/spec-review/SKILL.md:1-16` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/specification/SKILL.md:1-17` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `plugins/patrol-workflow/skills/test-strategy/SKILL.md:1-40` | rewrite | content/personas | F2 | the omni set, rewritten to the `.patrol` stage contract and digest-pinned |
| `rubrics/build.yaml:1-26` | rewrite | content/rubrics | F2, F3 | F2: one review rubric for the three stages; F3: per-stage rubrics and floors |
| `rubrics/plan.yaml:1-32` | rewrite | content/rubrics | F2, F3 | F2: one review rubric for the three stages; F3: per-stage rubrics and floors |
| `rubrics/spec.yaml:1-33` | rewrite | content/rubrics | F2, F3 | F2: one review rubric for the three stages; F3: per-stage rubrics and floors |
| `schemas/result.schema.json:1-314` | port | kernel | F1 | the task and result schemas of a turn |
| `schemas/task.schema.json:1-165` | port | kernel | F1 | the task and result schemas of a turn |
| `scripts/check-secrets.ts:1-32` | do not bring | - | - | replaced by gitleaks with the v0 rules |
| `scripts/configure.expected.yaml:1-181` | do not bring | - | - | the v1 family configure step |
| `scripts/configure.test.ts:1-149` | do not bring | - | - | the v1 family configure step |
| `scripts/configure.ts:1-123` | do not bring | - | - | the v1 family configure step |
| `scripts/install.ts:1-58` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/credentials.test.ts:1-476` | rewrite | platform | F8 | harness credentials at install, never in argv |
| `scripts/install/credentials.ts:1-590` | rewrite | platform | F8 | harness credentials at install, never in argv |
| `scripts/install/doctor.ts:1-133` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/exec.ts:1-176` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/gateway.ts:1-91` | do not bring | omni | F6 | the OpenShell gateway belongs to the runtime extension |
| `scripts/install/patrol.ts:1-55` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/pending-arch.ts:1-17` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/pending-secrets.ts:1-37` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform.test.ts:1-39` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/agent.ts:1-21` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/images.ts:1-88` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/index.ts:1-21` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/keychain.ts:1-24` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/launchd.ts:1-103` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/manager.test.ts:1-76` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/manager.ts:1-39` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/runtime.test.ts:1-27` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/runtime.ts:1-44` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/platform/systemd.ts:1-93` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/server.test.ts:1-119` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/server.ts:1-53` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/install/testing.ts:1-45` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/lifecycle.test.ts:1-149` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/lifecycle.ts:1-192` | rewrite | platform | F8 | install, lifecycle and the service managers (launchd, systemd), with the v0 A13 lessons |
| `scripts/secrets.test.ts:1-90` | do not bring | - | - | v0's src/secrets.ts is the source (A6) |
| `scripts/secrets.ts:1-72` | do not bring | - | - | v0's src/secrets.ts is the source (A6) |
| `tsconfig.base.json:1-19` | do not bring | - | - | tooling; v0's tooling is the base |
| `tsconfig.json:1-7` | do not bring | - | - | tooling; v0's tooling is the base |

## The A4a disposition (F2)

The 13 `contract/module` rows above were decided in A4a: the predecessor's backend-module manifest is **evidence**
only. Its strict-parse style, its version refusal and its fixture-driven tests survive in
`packages/contract` (`@patrolworks/contract`); the deployable backend fields (`health`, `services`, `listen`,
`database`, `lifecycle`) do not become extension fields. The telemetry envelope has **no source file at the pins**
(the #56 finding): it is specified by ADR 0005 and the F7 design note, never by a `contract/module` file.

## The A4b disposition (F2)

The engine port lands in `platform` (`src/engine/port.ts`) with the fake and the shared contract in `testing`, the
Docker adapter and the Apple skeleton; the reference extension is the local OCI layout under
`test/support/reference-extension`, and the reference cycle lives in `orchestrator` (the engine never imports the
contract). The Docker job is path-filtered (`ci-engine.yml`); the Apple suite is `workflow_dispatch` on a maintainer
SHA, a dedicated runner/user/namespace, the self-test in the first 30 s and no prune (`docs/runbooks/apple-engine.md`).
The predecessor rows (`contract/runtime/*`, `src/engine/*`, `test/engine/*`) keep the v1.1 (namespaces, secrets by env
file); the newer behaviour wins per case. After two review rounds or 2x the estimate, the ADR amendment moves the
remaining real-engine hardening (the Apple suite run, the layout promotion) to F3.

## The R disposition (F2)

The three per-stage v0 rubrics (`rubrics/spec.yaml`, `plan.yaml`, `build.yaml`) land at F2 as **one** review rubric in
`content/rubrics/review`: the four keys `correctness`, `tests`, `scope`, `safety`, one line per review stage and the
same 0-4 scale, digest-pinned (bare hex, canonical JSON, `stableStringify`) and written whole into
`.patrol/rubric.json` so the reviewer reads the criteria, not only the names. The kernel's scale is the worst finding
in a key: blocking caps at 1, major at 2, minor at 3, none is 4, and 0 is the reviewer's declaration that the artifact
is absent (still a blocking finding with a location). Per-stage rubrics and the rubric floors stay F3. The seeded
candidate (`test/support/rubric/seeded.ts`) is the rubric's own sanity reference, not the A/B held-out set.

## The A5 bundle (F2)

The four roles land as digest-pinned content: the **spec** persona (`patrol-workflow/agents/analyst.md`) writes the
seven sections (Problem, Contract impact, Requirements with the near-miss negative proof, Demo, Prerequisites, Budget
and cap, Out of scope) and carries the S1-S6 lessons; the **plan** persona (`architect.md`) writes the six sections
(Seams, Flow, Tasks, Failure modes, Runtime/env/deadline, Risks and the cut line) and carries P1-P6; the **build**
persona (`content/personas/developer`) carries the result-shape, one-git-environment, lease and red-first lessons; the
**review** persona (`content/personas/reviewer`) reads the rubric as data and scores each key by its worst finding,
with every finding located. The F1 examples live in the `specification` and `planning` skills, and the gate lint
writes a spec and a plan to those sections through `specGates`/`planGates`. The A/B runner is
`test/support/ab/runner.ts` (the sixty-call plan, the blind order, the per-case catch over three runs and the
registered threshold), and `scripts/ab-report.ts` is the operator's run (`docs/runbooks/a5-ab.md`): arm A is the frozen
baseline reviewer, arm B the bundle's, and the report records the digests, the outcome and the verdict.
