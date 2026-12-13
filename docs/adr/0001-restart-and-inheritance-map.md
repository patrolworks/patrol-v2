# ADR 0001: Restart from v0 and omni, and the inheritance map

- **Status:** accepted, 2026-12-13
- **Deciders:** the maintainer; voted by claude, codex, agy and ds

## Context

Patrol v2 restarts in a new repository. It has two predecessors, both kept private:

- **v0** (`patrolworks/patrol-v0-archive`): a host with a shell, PostgreSQL, a supervisor, docker and apple engine
  adapters, and the start of a module contract. It shipped tags v0.0.1 to v0.0.4, plus a reviewed 0.0.5 shell pull
  request (PR #24) that was never merged. Its standards, failure classes and lessons are the most tested part of it.
- **omni** (`patrolworks/omnipatrol-v1`): the flow engine. It has rounds of candidates, blind review, deterministic
  selection, harness adapters, a publisher, problems and improvement, and an OpenShell runtime.

The v0 rewrite lost solutions its own predecessor had, and met each again as a defect
([failure class 21](../standards/failure-classes.md)). v2 carries both predecessors over on purpose, file by file.

## Decision

1. **The v2 Patrol is the orchestrator,** with the layers of [ARCHITECTURE.md](../../ARCHITECTURE.md). Most of omni
   becomes Patrol. omni, as an extension, keeps only the OpenShell runtime.
2. **Nothing comes over without a row in the map below** (rule A20): source, test and fixture files alike. A test or
   fixture is placed by the behaviour it proves, at the first phase where that behaviour can run, not by the folder
   it sits in. A suite that proves behaviours of several phases is a `rewrite`, and its note names the subset of
   each phase. Each row has:
   - `path:start-end` at a pinned commit;
   - a decision: **port** (bring the behaviour and its tests), **rewrite** (keep the behaviour, write new code) or
     **do not bring**;
   - the destination: a package of this repository, or an extension;
   - the phase;
   - a note.
3. **The map is a merge gate.**
   - `scripts/ci/check-inheritance-map.py` validates every row of the map tables, and fails when a row is malformed,
     when a source appears twice, or when a package or app directory exists without a port or rewrite row naming it
     as its destination. A port or rewrite row must name its phase.
   - New packages with no predecessor are listed under [New packages](#new-packages).
   - Porting a file that has no row means adding the row first, in a reviewed pull request.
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
| content/personas | F2 | the v0 reviewer persona and the omni plugin `plugins/patrol-workflow`, as content with its own version |

## The map

### v0

| source | decision | destination | phase | note |
| --- | --- | --- | --- | --- |
| `scripts/evidence.ts:1-4` | rewrite | platform | F0 | the `evidence.json` writer, with the runtime mode |
| `scripts/generate-apple-fixtures.ts:1-230` | port | testing | F2 | fixtures by allowlist from synthetic resources (A10) |
| `src/cli.ts:1-317` | rewrite | apps/patrol | F0 | the CLI composition root |
| `src/config.ts:1-254` | port | platform | F0 | strict configuration: duplicate and unknown keys refused |
| `src/doctor.ts:1-20` | port | platform | F0 | typed health and exit codes from states (A5) |
| `src/engine/apple.ts:1-237` | port | platform | F2 | the apple adapter; the parser fails closed on unknown shapes |
| `src/engine/factory.ts:1-8` | port | platform | F2 | engine selection in the composition root (class 19) |
| `src/engine/runtime.ts:1-321` | port | platform | F2 | the engine port and the docker adapter; abortable spawn with a declared environment |
| `src/evidence.ts:1-129` | port | platform | F0 | evidence schema |
| `src/install/install.ts:1-193` | rewrite | platform | F8 | install of the daemon, with the A13 lessons |
| `src/install/supervisor-process.ts:1-209` | port | platform | F8 | persisted supervisor identity (A11) |
| `src/log.ts:1-78` | port | platform | F0 | the redacting logger, fail-closed (A7, A9) |
| `src/port.ts:1-27` | port | platform | F1 | the free-port check by a real bind on 127.0.0.1 |
| `src/postgres/image-index.ts:1-76` | port | platform | F2 | the amd64 and arm64 image index check, for any image |
| `src/postgres/postgres.ts:1-529` | do not bring | - | - | the core store is SQLite; the lessons stay as classes 15 and 22 |
| `src/secrets.ts:1-162` | port | platform | F0 | secret files with proven ancestors (A6) |
| `src/shell/manager.ts:1-104` | do not bring | - | - | process management belongs to the supervisor (F8) |
| `src/shell/nav.ts:1-31` | do not bring | - | - | the UI starts from the flow console, not the v0 pages |
| `src/stdio.ts:1-46` | port | platform | F0 | the one output boundary (A9) |
| `src/supervisor/clock.ts:1-24` | port | platform | F1 | the injected clock |
| `src/supervisor/entry.ts:1-38` | port | platform | F8 | the supervisor: one teardown, stop budget (A12) |
| `src/supervisor/process.ts:1-102` | port | platform | F8 | the supervisor: one teardown, stop budget (A12) |
| `src/supervisor/supervisor.ts:1-191` | port | platform | F8 | the supervisor: one teardown, stop budget (A12) |
| `src/supervisor/unit.ts:1-27` | port | platform | F8 | the supervisor: one teardown, stop budget (A12) |
| `src/supervisor/writers.ts:1-54` | port | platform | F8 | the supervisor: one teardown, stop budget (A12) |
| `test/cli.test.ts:1-64` | rewrite | apps/patrol | F0 | tests of the CLI composition root |
| `test/config-cli.test.ts:1-271` | port | platform | F0 | tests of the strict configuration |
| `test/config.test.ts:1-156` | port | platform | F0 | tests of the strict configuration |
| `test/doctor.test.ts:1-24` | port | platform | F0 | tests of the typed doctor |
| `test/engine/apple.test.ts:1-76` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/contract.ts:1-172` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/factory.test.ts:1-21` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/fake.test.ts:1-12` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/fixtures/apple-ls.json:1-32` | port | testing | F2 | allowlisted fixtures from synthetic resources (class 20) |
| `test/engine/fixtures/apple-volume-list.json:1-11` | port | testing | F2 | allowlisted fixtures from synthetic resources (class 20) |
| `test/engine/real.test.ts:1-25` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/engine/spawn.test.ts:1-17` | port | testing | F2 | the engine contract suite against fake and real (T3) |
| `test/evidence.test.ts:1-57` | port | platform | F0 | tests of the evidence schema |
| `test/guards.test.ts:1-145` | port | testing | F1 | the code guards: environment, spread, stdio, history words |
| `test/install/install.test.ts:1-214` | port | platform | F8 | install tests across process boundaries (T3, T4) |
| `test/install/real.test.ts:1-269` | port | platform | F8 | install tests across process boundaries (T3, T4) |
| `test/log-contract.ts:1-110` | port | testing | F0 | the logger contract suite |
| `test/log.test.ts:1-163` | port | platform | F0 | tests of the redacting logger |
| `test/output-boundary.test.ts:1-29` | port | platform | F0 | the output boundary proof (T5) |
| `test/port.test.ts:1-42` | port | platform | F1 | tests of the real-bind port check |
| `test/postgres/fake.test.ts:1-709` | do not bring | - | - | tests of the PostgreSQL install, not brought with it |
| `test/postgres/image-index.test.ts:1-45` | port | platform | F2 | tests of the image index check |
| `test/postgres/image-index/real.test.ts:1-9` | port | platform | F2 | tests of the image index check |
| `test/postgres/real.test.ts:1-328` | do not bring | - | - | tests of the PostgreSQL install, not brought with it |
| `test/shell/manager.test.ts:1-68` | do not bring | - | - | follows src/shell/manager.ts |
| `test/shell/nav.test.ts:1-29` | do not bring | - | - | follows src/shell/nav.ts |
| `test/supervisor/fake.test.ts:1-151` | port | platform | F8 | supervisor tests: order with barriers (T2), real teardown (T4) |
| `test/supervisor/process-contract.ts:1-19` | port | platform | F8 | supervisor tests: order with barriers (T2), real teardown (T4) |
| `test/supervisor/real.test.ts:1-124` | port | platform | F8 | supervisor tests: order with barriers (T2), real teardown (T4) |
| `test/supervisor/unit.test.ts:1-33` | port | platform | F8 | supervisor tests: order with barriers (T2), real teardown (T4) |
| `test/support/fake-process.ts:1-133` | port | testing | F1 | the fake process group |
| `test/support/fake-runtime.ts:1-95` | port | testing | F2 | the fake engine |

### v0 shell, at the PR #24 head

| source | decision | destination | phase | note |
| --- | --- | --- | --- | --- |
| `src/shell/commands.ts:1-966` | rewrite | platform | F5 | the doctor login proof by challenge; the post-logout probe made tri-state (class 13) |
| `src/shell/entry.ts:1-85` | port | apps/shell | F5 | the server entry without reusePort, and the allowed hosts |
| `src/shell/pg-store.ts:1-137` | rewrite | orchestrator | F5 | on SQLite: the atomic throttle (class 23) and session queries |
| `src/shell/server.ts:1-325` | port | apps/patrol | F1, F5 | Host allowlist with strict parse and exact Origin at F1; session, CSRF and the doctor-proof route at F5 |
| `src/shell/store.ts:1-57` | port | orchestrator | F5 | the user and session store interface |
| `test/shell/commands.test.ts:1-980` | rewrite | platform | F5 | the doctor proof tests, plus a throwing post-logout probe |
| `test/shell/real.test.ts:1-285` | rewrite | orchestrator | F5 | the real-store tests, on SQLite: 20 parallel logins, one count |
| `test/shell/server.test.ts:1-753` | port | apps/patrol | F1, F5 | Host and Origin tests at F1; session, CSRF and throttle tests at F5 |
| `test/shell/store-fake.test.ts:1-10` | port | testing | F5 | the store contract against the fake |
| `test/support/fake-user-store.ts:1-85` | port | testing | F5 | the fake user store |
| `test/support/user-store-contract.ts:1-97` | port | testing | F5 | the user store contract, with the parallel-login case |

### omni

Destinations `omni`, `tracepatrol` and `contextpatrol` are extension repositories: the code goes there, not here.

| source | decision | destination | phase | note |
| --- | --- | --- | --- | --- |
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
| `apps/bridge/src/main.ts:1-6` | rewrite | apps/patrol | F1 | the daemon composition root |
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
| `packages/config/src/workflows.ts:1-323` | port | orchestrator | F1 | stage and round configuration |
| `packages/host/src/cli-board.ts:1-102` | rewrite | apps/patrol | F1 | the CLI over the API |
| `packages/host/src/cli-doctor.ts:1-224` | rewrite | apps/patrol | F1 | the CLI over the API |
| `packages/host/src/cli-show.ts:1-86` | rewrite | apps/patrol | F1 | the CLI over the API |
| `packages/host/src/cli-stats.ts:1-158` | rewrite | apps/patrol | F5, F7 | subset at F5: the stats reports beside the UI metrics; the memory and skills reports at F7 |
| `packages/host/src/cli.ts:1-524` | rewrite | apps/patrol | F1 | the CLI over the API |
| `packages/host/src/contextpatrol/client.ts:1-158` | do not bring | contextpatrol | F7 | becomes the context kind adapter in the extension's repository |
| `packages/host/src/contextpatrol/contract/protocol.test.ts:1-33` | do not bring | contextpatrol | F7 | becomes the context kind adapter in the extension's repository |
| `packages/host/src/contextpatrol/contract/protocol.ts:1-175` | do not bring | contextpatrol | F7 | becomes the context kind adapter in the extension's repository |
| `packages/host/src/contextpatrol/contract/read-api.test.ts:1-14` | do not bring | contextpatrol | F7 | becomes the context kind adapter in the extension's repository |
| `packages/host/src/fitness.test.ts:1-23` | port | testing | F1 | architecture fitness: the import direction guard |
| `packages/host/src/forge/forgejo/client.test.ts:1-95` | do not bring | - | - | no consumer; reconsidered with a brief |
| `packages/host/src/forge/forgejo/client.ts:1-367` | do not bring | - | - | no consumer; reconsidered with a brief |
| `packages/host/src/forge/github/client.test.ts:1-251` | port | orchestrator | F4 | the real forge |
| `packages/host/src/forge/github/client.ts:1-398` | port | orchestrator | F4 | the real forge |
| `packages/host/src/forge/github/errors.ts:1-33` | port | orchestrator | F4 | the real forge |
| `packages/host/src/forge/github/graphql.ts:1-38` | port | orchestrator | F4 | the real forge |
| `packages/host/src/forge/github/http.ts:1-134` | port | orchestrator | F4 | the real forge |
| `packages/host/src/forge/github/project.ts:1-196` | do not bring | - | - | the GitHub Project mirror; reconsidered after F5 |
| `packages/host/src/forge/local/code.ts:1-211` | port | orchestrator | F1 | the local Git forge of the vertical slice |
| `packages/host/src/forge/open.ts:1-213` | rewrite | orchestrator | F1, F4 | subset at F1: opening the local forge; GitHub repositories and their secrets at F4; Forgejo not brought (no consumer) |
| `packages/host/src/forge/ports.ts:1-135` | port | orchestrator | F1 | the forge ports |
| `packages/host/src/git/fetch-commits.test.ts:1-54` | port | orchestrator | F1, F4 | publisher: candidate branches and the single PR |
| `packages/host/src/git/fetch-commits.ts:1-104` | port | orchestrator | F1, F4 | publisher: candidate branches and the single PR |
| `packages/host/src/git/instructions.ts:1-32` | port | orchestrator | F1, F4 | publisher: candidate branches and the single PR |
| `packages/host/src/git/publisher.ts:1-478` | port | orchestrator | F1, F4 | publisher: candidate branches and the single PR |
| `packages/host/src/harness/agy/index.ts:1-155` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/claude/cache.test.ts:1-14` | port | orchestrator | F1 | the first real harness adapter (the one real local run of F1) |
| `packages/host/src/harness/claude/index.ts:1-130` | port | orchestrator | F1 | the first real harness adapter (the one real local run of F1) |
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
| `packages/host/src/harness/index.ts:1-28` | port | orchestrator | F1 | harness registry |
| `packages/host/src/harness/opencode/index.ts:1-108` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/pi/index.ts:1-131` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/quota.ts:1-69` | port | orchestrator | F3 | quota and the remaining CLIs |
| `packages/host/src/harness/tools.ts:1-51` | port | orchestrator | F1 | harness tool lists |
| `packages/host/src/harness/types.ts:1-90` | port | orchestrator | F1 | harness adapter types |
| `packages/host/src/improve/gate.ts:1-116` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/inputs.ts:1-148` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/publish.ts:1-86` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/result.ts:1-47` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/run.ts:1-272` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/runs.ts:1-121` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/improve/trigger.ts:1-48` | port | orchestrator | F2, F3 | the improvement card: a stub at F2, the full loop at F3 |
| `packages/host/src/index.ts:1-136` | rewrite | apps/patrol | F1 | composition root |
| `packages/host/src/live/github.live.test.ts:1-125` | port | orchestrator | F4 | live GitHub round trip: comments, columns, labels |
| `packages/host/src/live/harness.live.test.ts:1-71` | port | orchestrator | F1 | live read of a turn |
| `packages/host/src/live/openshell.live.test.ts:1-88` | port | orchestrator | F6 | live OpenShell turn |
| `packages/host/src/live/support.ts:1-31` | port | orchestrator | F1 | live read of a turn |
| `packages/host/src/log.test.ts:1-142` | do not bring | - | - | replaced by the v0 redacting logger |
| `packages/host/src/log.ts:1-124` | do not bring | - | - | replaced by the v0 redacting logger |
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
| `packages/host/src/reconcile/board.ts:1-213` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/build-quota.ts:1-90` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/ci-memory.ts:1-107` | do not bring | tracepatrol | F7 | memory input belongs to the trace extension adapter |
| `packages/host/src/reconcile/commands.ts:1-43` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/context.test.ts:1-35` | port | orchestrator | F1 | the reconcile loop's shared context: the bridge type, size limits, work and the execution log (not the context kind) |
| `packages/host/src/reconcile/context.ts:1-330` | port | orchestrator | F1 | the reconcile loop's shared context: the bridge type, size limits, work and the execution log (not the context kind) |
| `packages/host/src/reconcile/deploy.ts:1-151` | port | orchestrator | F4 | authorized deploy |
| `packages/host/src/reconcile/discover.ts:1-134` | port | orchestrator | F4 | commands discovered in GitHub comments |
| `packages/host/src/reconcile/events.ts:1-157` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/handoff.ts:1-84` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/loop.ts:1-215` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/memory-input.ts:1-85` | do not bring | tracepatrol | F7 | memory input belongs to the trace extension adapter |
| `packages/host/src/reconcile/mirror.ts:1-93` | do not bring | - | - | the GitHub Project mirror; reconsidered after F5 |
| `packages/host/src/reconcile/operator.ts:1-224` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/outbox.ts:1-412` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/ports.ts:1-66` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/repo-instructions.ts:1-38` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/requests.ts:1-103` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/round.ts:1-402` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/selection.ts:1-351` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/step-context.ts:1-132` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/timing.ts:1-50` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
| `packages/host/src/reconcile/trace.ts:1-145` | port | orchestrator | F1 | Markdown traces of rounds and decisions; worker text sanitized so it cannot forge markers (not telemetry) |
| `packages/host/src/reconcile/turn.ts:1-538` | port | orchestrator | F1, F3 | the reconcile loop: rounds, turns, selection, outbox, handoff |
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
| `packages/host/src/tracepatrol/redact.ts:1-5` | do not bring | tracepatrol | F7 | becomes the trace kind adapter in the extension's repository |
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
| `packages/kernel/src/commands.test.ts:1-181` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/commands.ts:1-117` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/contracts.test.ts:1-319` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/contracts.ts:1-462` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/fitness.test.ts:1-23` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/gates.ts:1-124` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/index.ts:1-89` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/problems.test.ts:1-34` | port | kernel | F2 | problems with a structured class and cause |
| `packages/kernel/src/problems.ts:1-69` | port | kernel | F2 | problems with a structured class and cause |
| `packages/kernel/src/rounds.test.ts:1-129` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/rounds.ts:1-156` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/rubrics.ts:1-84` | port | kernel | F3 | rubrics, intact |
| `packages/kernel/src/scheduler.test.ts:1-23` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/scheduler.ts:1-30` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/schemas-cli.ts:1-11` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/schemas.test.ts:1-12` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/schemas.ts:1-16` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/scoring.test.ts:1-260` | port | kernel | F3 | deterministic selection, intact |
| `packages/kernel/src/scoring.ts:1-147` | port | kernel | F3 | deterministic selection, intact |
| `packages/kernel/src/workflow.test.ts:1-93` | port | kernel | F1 | the pure flow |
| `packages/kernel/src/workflow.ts:1-77` | port | kernel | F1 | the pure flow |
| `packages/testing/fixtures/suite/java-lib/src/main/java/lib/Counter.java:1-9` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/java-lib/src/main/java/lib/Report.java:1-9` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/py-api/app/handler.py:1-6` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/py-api/app/store.py:1-5` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/ts-web/package.json:1-5` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/ts-web/src/page.ts:1-6` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/fixtures/suite/ts-web/src/store.ts:1-4` | port | testing | F7 | the sample repositories of the context suite |
| `packages/testing/src/accounts.test.ts:1-38` | port | testing | F4 | GitHub App accounts per owner and their secrets |
| `packages/testing/src/build-quota.test.ts:1-305` | port | testing | F3 | quota closing one slot while a sibling continues |
| `packages/testing/src/build.test.ts:1-260` | port | testing | F4 | pull request checks: pending, green, red rework, timeout |
| `packages/testing/src/candidates.test.ts:1-381` | port | testing | F3 | candidate scoring and tie-breaks |
| `packages/testing/src/ci-plan-context.ts:1-179` | do not bring | contextpatrol | F7 | context A/B tooling |
| `packages/testing/src/ci-runners.test.ts:1-26` | do not bring | - | - | guards omni's own self-hosted runner workflows |
| `packages/testing/src/cli-show.test.ts:1-338` | port | testing | F1 | the CLI show of a card, control characters neutralized |
| `packages/testing/src/cli.test.ts:1-865` | port | testing | F1 | the CLI: one pass, bad configuration and the lock exit codes |
| `packages/testing/src/compare-plan-context.ts:1-306` | do not bring | contextpatrol | F7 | context A/B tooling |
| `packages/testing/src/context-client.test.ts:1-101` | port | testing | F7 | the context kind client |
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
| `packages/testing/src/fitness.test.ts:1-89` | port | testing | F1 | architecture fitness: the file line limit |
| `packages/testing/src/fix.test.ts:1-263` | port | testing | F4 | the fix command fed by pull request review comments |
| `packages/testing/src/flow.test.ts:1-623` | rewrite | testing | F1, F4 | subset at F1: the local flow to a branch, transitions logged, sandboxes removed; the ready pull request at F4 |
| `packages/testing/src/forge-contract.test.ts:1-262` | rewrite | testing | F1, F4 | subset at F1: the forge contract on the local backend and the fake forge, fetchCommits on the local backend and the refusal of a partial commit id; the GitHub fetchCommits case at F4; the Forgejo case not brought (no consumer) |
| `packages/testing/src/handoff.test.ts:1-140` | rewrite | testing | F1, F3 | subset at F1: the stage handoff with one candidate; every slot sharing one handoff at F3 |
| `packages/testing/src/impact.test.ts:1-231` | port | testing | F7 | codebase impact context for reviewers |
| `packages/testing/src/improve-discard.test.ts:1-192` | port | testing | F4 | discarding a proposal closes its remote issue |
| `packages/testing/src/improve-gate.test.ts:1-412` | port | testing | F2 | the improvement evidence gate in a real checkout |
| `packages/testing/src/improve-run.test.ts:1-247` | port | testing | F2 | the improvement run: persona, inputs, read-only turn |
| `packages/testing/src/improve-runs.test.ts:1-164` | port | testing | F4 | the improve command from comments, with write permission |
| `packages/testing/src/intervention.test.ts:1-345` | port | testing | F1 | operator intervention: handoff, retry generation, reader ignored |
| `packages/testing/src/keys.test.ts:1-17` | port | testing | F1 | key handling |
| `packages/testing/src/lessons.test.ts:1-143` | port | testing | F7 | memory records from findings |
| `packages/testing/src/manifest.test.ts:1-93` | port | testing | F2 | the module manifest against the contract |
| `packages/testing/src/memory-input.test.ts:1-178` | port | testing | F7 | memory input per attempt |
| `packages/testing/src/memory.test.ts:1-157` | port | testing | F7 | memory for producers, never reviewers |
| `packages/testing/src/mirror.test.ts:1-163` | do not bring | - | - | the GitHub Project mirror; reconsidered after F5 |
| `packages/testing/src/native-issues.test.ts:1-193` | port | testing | F1 | native issues with Git and sandbox checks |
| `packages/testing/src/neutral.test.ts:1-36` | port | testing | F2 | default rubrics and personas name no stack |
| `packages/testing/src/no-integrations.test.ts:1-46` | port | testing | F1 | Patrol with no integration runs a card to Done |
| `packages/testing/src/no-legacy.test.ts:1-71` | port | testing | F1 | the no-legacy guard |
| `packages/testing/src/one-candidate.test.ts:1-126` | rewrite | testing | F1, F3 | subset at F1: slot A only, one winner, review rework and limit; the quota hold at F3 |
| `packages/testing/src/operator.test.ts:1-102` | rewrite | testing | F1, F5 | subset at F1: one command path for comments and the CLI; the console path at F5 |
| `packages/testing/src/plan-context.test.ts:1-468` | port | testing | F7 | plan context pinning |
| `packages/testing/src/plugin-task.test.ts:1-112` | port | testing | F2 | persona bundles staged into the task |
| `packages/testing/src/plugin.test.ts:1-234` | port | testing | F2 | plugin loading and persona hashes |
| `packages/testing/src/proposals-view.test.ts:1-35` | port | testing | F5 | the proposals view |
| `packages/testing/src/publish.test.ts:1-303` | rewrite | testing | F1, F4 | subset at F1: candidate branches pushed to the local forge, idempotent after a crash; the GitHub publisher at F4 |
| `packages/testing/src/pull-review.test.ts:1-367` | port | testing | F4 | pull request review requests per provider and SHA |
| `packages/testing/src/quota.test.ts:1-227` | port | testing | F3 | quota fallback across reviewer profiles |
| `packages/testing/src/repo-instructions.test.ts:1-143` | port | testing | F1 | repository instructions in the task |
| `packages/testing/src/repos.test.ts:1-13` | port | testing | F1 | repository resolution of a card |
| `packages/testing/src/requests.test.ts:1-82` | port | testing | F1 | machine requests applied once, also after a bridge outage |
| `packages/testing/src/skills.test.ts:1-23` | port | testing | F2 | persona skills |
| `packages/testing/src/stats.test.ts:1-145` | port | testing | F5 | metrics for the UI, from pull request outcomes |
| `packages/testing/src/suite.integration.test.ts:1-121` | port | testing | F7 | the context suite on sample repositories |
| `packages/testing/src/telemetry.test.ts:1-250` | port | testing | F7 | telemetry spans per harness |
| `packages/testing/src/typed-context.test.ts:1-247` | port | testing | F7 | typed contexts per stage |
| `packages/testing/src/workflows.test.ts:1-337` | port | testing | F3 | several workflows and shared limits across cards |
| `packages/testing/src/world.ts:1-352` | port | testing | F1 | the fake world builder |
