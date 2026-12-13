# ADR 0001 audit: runtime and effective imports

- **Date:** 2026-12-13, for PR #1, at the maintainer's request after review rounds of failure class 17
- **Sources:** v0 `e7698a9` (and the PR #24 shell at `b6efdb3`), omni `e394dc0`, the commits pinned in
  [ADR 0001](0001-restart-and-inheritance-map.md#pinned-commits)

This is the proof of the sweep behind the [inheritance map](0001-restart-and-inheritance-map.md#the-map), not a
second map. The map decides; this table shows what was read to decide.

## Method

1. **Coverage.** Every tracked file of two inventories has exactly one row in the map, 575 rows:
   - v0's 89 files at `e7698a9`, where the 11 shell files changed by PR #24 are read at its head `b6efdb3` instead:
     78 rows at `e7698a9` and 11 at `b6efdb3`;
   - omni's 486 files at `e394dc0`.
2. **Scope of this table.** Every row with F1 or F2 in its phase, and every row that touches an engine, a store or
   database, a forge, a harness, memory, a runtime or the fake world: 318 rows.
3. **Effective imports.** For each TypeScript source, every relative import is resolved against the map. A `!`
   marks an import of a module brought in a later phase, or not brought.
4. **Runtime of the executed path,** detected in the pinned source: `postgres` (Bun's SQL client, a PostgreSQL URL,
   a disposable PostgreSQL), `sqlite`, `process` (spawned children), `git`, `network`, `openshell`, `container` (the
   docker or Apple engine CLI) and `github`.
5. **Rules checked.**
   - A **port** brings the file whole, so it may import only what its phase or an earlier one brings.
   - A whole port at F1 may not run PostgreSQL, OpenShell, a container engine or GitHub; at F2, not PostgreSQL,
     OpenShell or GitHub.
   - A **rewrite** brings only its phase's path, and its row names the subset of each phase. Its `!` imports are the
     hooks that join in their own phase.
6. **Result.** 318 rows read: 131 ports, 128 rewrites and
   59 not brought. No port imports a later phase or a module not brought, and no whole port
   runs a runtime its phase excludes.

## Table

| source | tree | runtime found | effective imports (`!` later or not brought) | external imports | decision | phase | check |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `scripts/generate-apple-fixtures.ts:1-230` | v0 | process, container | - | node:fs, node:path | port | F2 | ok |
| `src/engine/apple.ts:1-237` | v0 | - | src/engine/runtime.ts | - | port | F2 | ok |
| `src/engine/factory.ts:1-8` | v0 | - | src/config.ts, src/engine/apple.ts, src/engine/runtime.ts | - | port | F2 | ok |
| `src/engine/runtime.ts:1-321` | v0 | process | src/supervisor/unit.ts | - | port | F2 | ok |
| `src/port.ts:1-27` | v0 | - | - | node:net | port | F1 | ok |
| `src/postgres/image-index.ts:1-76` | v0 | network | - | - | port | F2 | ok |
| `src/postgres/postgres.ts:1-529` | v0 | postgres | src/engine/runtime.ts, src/log.ts, src/secrets.ts, src/supervisor/clock.ts | bun, node:crypto, node:fs, node:path | do not bring | - | ok |
| `src/shell/pg-store.ts:1-137` | v0 | postgres | src/shell/store.ts | bun | rewrite | F5 | ok |
| `src/shell/server.ts:1-325` | v0 | - | src/shell/nav.ts!, src/shell/store.ts! | node:crypto | rewrite | F1, F5 | ok |
| `src/shell/store.ts:1-57` | v0 | - | - | - | port | F5 | ok |
| `src/supervisor/clock.ts:1-24` | v0 | - | - | - | port | F1 | ok |
| `src/supervisor/process.ts:1-102` | v0 | process | src/supervisor/unit.ts | - | port | F1 | ok |
| `src/supervisor/unit.ts:1-27` | v0 | - | - | - | port | F1 | ok |
| `test/engine/apple.test.ts:1-76` | v0 | process, container | src/engine/apple.ts, test/engine/contract.ts | node:fs, node:path | port | F2 | ok |
| `test/engine/contract.ts:1-172` | v0 | - | src/engine/runtime.ts | node:fs, node:net, node:os, node:path | port | F2 | ok |
| `test/engine/factory.test.ts:1-21` | v0 | - | src/config.ts, src/engine/apple.ts, src/engine/factory.ts, src/engine/runtime.ts | - | port | F2 | ok |
| `test/engine/fake.test.ts:1-12` | v0 | - | test/engine/contract.ts, test/support/fake-runtime.ts | - | port | F2 | ok |
| `test/engine/fixtures/apple-ls.json:1-32` | v0 | - | - | - | port | F2 | ok |
| `test/engine/fixtures/apple-volume-list.json:1-11` | v0 | - | - | - | port | F2 | ok |
| `test/engine/real.test.ts:1-25` | v0 | process, container | src/engine/runtime.ts, test/engine/contract.ts | - | port | F2 | ok |
| `test/engine/spawn.test.ts:1-17` | v0 | - | src/engine/runtime.ts | - | port | F2 | ok |
| `test/guards.test.ts:1-145` | v0 | - | - | node:fs, node:path | port | F1 | ok |
| `test/port.test.ts:1-42` | v0 | - | src/port.ts | node:net | port | F1 | ok |
| `test/postgres/fake.test.ts:1-709` | v0 | postgres | src/engine/runtime.ts, src/postgres/postgres.ts!, src/supervisor/clock.ts | node:fs, node:os, node:path | do not bring | - | ok |
| `test/postgres/image-index.test.ts:1-45` | v0 | - | src/postgres/image-index.ts, src/postgres/postgres.ts! | - | rewrite | F2 | ok |
| `test/postgres/image-index/real.test.ts:1-9` | v0 | - | src/postgres/image-index.ts, src/postgres/postgres.ts! | - | rewrite | F2 | ok |
| `test/postgres/real.test.ts:1-328` | v0 | postgres, process, container | src/engine/runtime.ts, src/postgres/postgres.ts!, src/supervisor/clock.ts | bun, node:fs, node:os, node:path | do not bring | - | ok |
| `test/shell/server.test.ts:1-753` | v0 | network | src/shell/server.ts, test/support/fake-user-store.ts! | node:crypto | rewrite | F1, F5 | ok |
| `test/shell/store-fake.test.ts:1-10` | v0 | - | test/support/fake-user-store.ts, test/support/user-store-contract.ts | - | port | F5 | ok |
| `test/supervisor/process-contract.ts:1-19` | v0 | process | src/supervisor/process.ts, src/supervisor/unit.ts | - | port | F1 | ok |
| `test/supervisor/unit.test.ts:1-33` | v0 | - | src/supervisor/unit.ts, src/supervisor/writers.ts! | - | rewrite | F1, F8 | ok |
| `test/support/fake-process.ts:1-133` | v0 | process | src/supervisor/clock.ts, src/supervisor/process.ts, src/supervisor/unit.ts | - | port | F1 | ok |
| `test/support/fake-runtime.ts:1-95` | v0 | - | src/engine/runtime.ts | - | port | F2 | ok |
| `test/support/fake-user-store.ts:1-85` | v0 | - | src/shell/store.ts | - | port | F5 | ok |
| `test/support/user-store-contract.ts:1-97` | v0 | - | src/shell/store.ts | - | port | F5 | ok |
| `.agents/skills/patrol-database/SKILL.md:1-134` | omni | - | - | - | do not bring | - | ok |
| `apps/api/src/server/address.test.ts:1-21` | omni | - | server/address.ts | - | rewrite | F1, F5 | ok |
| `apps/api/src/server/address.ts:1-17` | omni | - | - | - | rewrite | F1, F5 | ok |
| `apps/api/src/server/api/commands.ts:1-106` | omni | - | - | @omnipatrol/host | rewrite | F1, F5 | ok |
| `apps/api/src/server/api/index.ts:1-120` | omni | - | - | @omnipatrol/host | rewrite | F1, F5 | ok |
| `apps/api/src/server/live.test.ts:1-166` | omni | postgres | contract/database/testing.ts!, reconcile/events.ts, server/live.ts, store/db.ts | @omnipatrol/host | rewrite | F1, F5 | ok |
| `apps/api/src/server/live.ts:1-154` | omni | - | - | @omnipatrol/host | rewrite | F1, F5 | ok |
| `apps/api/src/server/main.ts:1-22` | omni | network | server/address.ts, server/server.ts, server/tokens.ts | @omnipatrol/config, @omnipatrol/host | rewrite | F1, F5 | ok |
| `apps/api/src/server/server.test.ts:1-291` | omni | postgres, network | contract/database/testing.ts!, server/server.ts, store/db.ts | @omnipatrol/config, @omnipatrol/host, node:path | rewrite | F1, F5 | ok |
| `apps/api/src/server/server.ts:1-158` | omni | network | server/api/commands.ts, server/api/index.ts, server/live.ts | @omnipatrol/host, node:crypto | rewrite | F1, F5 | ok |
| `apps/api/src/server/tokens.test.ts:1-31` | omni | - | server/tokens.ts | - | rewrite | F1, F5 | ok |
| `apps/api/src/server/tokens.ts:1-20` | omni | - | - | - | rewrite | F1, F5 | ok |
| `apps/bridge/src/main.ts:1-6` | omni | - | - | @omnipatrol/host | rewrite | F1 | ok |
| `contract/config/fixtures/tracepatrol.input.json:1-38` | omni | - | - | - | do not bring | - | ok |
| `contract/database/convention.md:1-13` | omni | - | - | - | do not bring | - | ok |
| `contract/database/convention.test.ts:1-47` | omni | - | contract/database/convention.ts! | - | do not bring | - | ok |
| `contract/database/convention.ts:1-78` | omni | - | - | - | do not bring | - | ok |
| `contract/database/migrate.test.ts:1-96` | omni | postgres, process | contract/database/migrate.ts!, contract/database/testing.ts! | bun | do not bring | - | ok |
| `contract/database/migrate.ts:1-37` | omni | postgres | - | bun | do not bring | - | ok |
| `contract/database/testing.ts:1-32` | omni | postgres | - | bun | do not bring | - | ok |
| `contract/database/version:1-1` | omni | - | - | - | do not bring | - | ok |
| `contract/module/README.md:1-55` | omni | - | - | - | rewrite | F2 | ok |
| `contract/module/example.json:1-71` | omni | - | - | - | rewrite | F2 | ok |
| `contract/module/fakes/consumer/patrol.module.json:1-42` | omni | - | - | - | rewrite | F2 | ok |
| `contract/module/fakes/fake.ts:1-76` | omni | - | contract/config/config.ts! | node:fs | rewrite | F2 | ok |
| `contract/module/fakes/fakes.test.ts:1-56` | omni | process | contract/module/fakes/index.ts, contract/module/manifest.ts | node:fs, node:os, node:path | rewrite | F2 | ok |
| `contract/module/fakes/index.ts:1-25` | omni | - | - | node:fs, node:path | rewrite | F2 | ok |
| `contract/module/fakes/provider-scoped/patrol.module.json:1-45` | omni | - | - | - | rewrite | F2 | ok |
| `contract/module/fakes/provider-static/patrol.module.json:1-48` | omni | - | - | - | rewrite | F2 | ok |
| `contract/module/invalid.example.json:1-26` | omni | - | - | - | rewrite | F2 | ok |
| `contract/module/manifest.test.ts:1-68` | omni | - | contract/module/manifest.ts | node:fs, node:path | rewrite | F2 | ok |
| `contract/module/manifest.ts:1-295` | omni | - | - | node:fs, node:path | rewrite | F2 | ok |
| `contract/module/module.schema.json:1-299` | omni | - | - | - | rewrite | F2 | ok |
| `contract/module/version:1-1` | omni | - | - | - | rewrite | F2 | ok |
| `contract/runtime/README.md:1-92` | omni | - | - | - | rewrite | F2 | ok |
| `contract/runtime/apple.ts:1-67` | omni | - | contract/runtime/engine.ts, contract/runtime/runtime.ts | - | rewrite | F2 | ok |
| `contract/runtime/docker.ts:1-72` | omni | container | contract/runtime/engine.ts, contract/runtime/runtime.ts | - | rewrite | F2 | ok |
| `contract/runtime/engine.ts:1-141` | omni | - | contract/runtime/runtime.ts | - | rewrite | F2 | ok |
| `contract/runtime/index.ts:1-37` | omni | container | contract/runtime/apple.ts, contract/runtime/docker.ts, contract/runtime/runtime.ts | - | rewrite | F2 | ok |
| `contract/runtime/namespace.test.ts:1-47` | omni | - | contract/runtime/index.ts | - | rewrite | F2 | ok |
| `contract/runtime/runtime.test.ts:1-308` | omni | container | contract/runtime/apple.ts, contract/runtime/docker.ts, contract/runtime/index.ts, contract/runtime/runtime.ts | - | rewrite | F2 | ok |
| `contract/runtime/runtime.ts:1-133` | omni | - | - | - | rewrite | F2 | ok |
| `contract/runtime/version:1-1` | omni | - | - | - | rewrite | F2 | ok |
| `deployment/openshell/gateway-server.toml:1-15` | omni | - | - | - | do not bring | F6 | ok |
| `deployment/openshell/profiles/patrol-agy.yaml:1-40` | omni | - | - | - | do not bring | F6 | ok |
| `deployment/openshell/profiles/patrol-claude.yaml:1-18` | omni | - | - | - | do not bring | F6 | ok |
| `deployment/openshell/profiles/patrol-codex.yaml:1-59` | omni | - | - | - | do not bring | F6 | ok |
| `deployment/openshell/profiles/patrol-github.yaml:1-25` | omni | - | - | - | do not bring | F6 | ok |
| `deployment/openshell/profiles/patrol-grok.yaml:1-34` | omni | - | - | - | do not bring | F6 | ok |
| `deployment/openshell/profiles/patrol-ollama.yaml:1-18` | omni | - | - | - | do not bring | F6 | ok |
| `deployment/openshell/profiles/patrol-opencode-go.yaml:1-18` | omni | - | - | - | do not bring | F6 | ok |
| `docs/adr/0013-state-lives-in-postgres.md:1-16` | omni | - | - | - | do not bring | - | ok |
| `docs/memory.md:1-39` | omni | - | - | - | do not bring | - | ok |
| `docs/openshell.md:1-71` | omni | - | - | - | do not bring | - | ok |
| `docs/tracepatrol-contract.md:1-201` | omni | - | - | - | do not bring | - | ok |
| `packages/config/src/config-path.test.ts:1-44` | omni | - | config-path.ts, load.ts | node:fs, node:os, node:path | rewrite | F1 | ok |
| `packages/config/src/config-path.ts:1-33` | omni | - | - | node:fs, node:path | rewrite | F1 | ok |
| `packages/config/src/configure.ts:1-248` | omni | - | load.ts, workflows.ts | zod | rewrite | F1 | ok |
| `packages/config/src/database.test.ts:1-35` | omni | postgres | database.ts! | - | do not bring | - | ok |
| `packages/config/src/database.ts:1-28` | omni | postgres | workflows.ts | - | do not bring | - | ok |
| `packages/config/src/index.ts:1-31` | omni | - | config-path.ts, configure.ts, database.ts!, integrations.ts, load.ts, versions.ts, workflows.ts | - | rewrite | F1 | ok |
| `packages/config/src/integrations.test.ts:1-93` | omni | network | load.ts | node:fs, node:os, node:path, yaml | rewrite | F1, F7 | ok |
| `packages/config/src/integrations.ts:1-39` | omni | - | - | zod | rewrite | F1 | ok |
| `packages/config/src/load.test.ts:1-302` | omni | postgres, openshell | load.ts | node:fs, node:os, node:path, yaml | rewrite | F1 | ok |
| `packages/config/src/load.ts:1-443` | omni | openshell | database.ts!, integrations.ts, workflows.ts | @omnipatrol/kernel, node:fs, node:os, node:path, yaml, zod | rewrite | F1 | ok |
| `packages/config/src/project.test.ts:1-49` | omni | - | load.ts | node:fs, node:os, node:path, yaml | rewrite | F1 | ok |
| `packages/config/src/repos.test.ts:1-49` | omni | openshell | load.ts | node:fs, node:os, node:path, yaml | rewrite | F1 | ok |
| `packages/config/src/versions.test.ts:1-49` | omni | openshell | versions.ts | node:fs, node:os, node:path, yaml | rewrite | F1 | ok |
| `packages/config/src/versions.ts:1-49` | omni | openshell | - | node:fs, yaml, zod | rewrite | F1 | ok |
| `packages/config/src/workflows.ts:1-323` | omni | - | - | @omnipatrol/kernel, node:path, zod | port | F1 | ok |
| `packages/host/src/cli-board.ts:1-102` | omni | - | forge/github/errors.ts, store/store.ts | @omnipatrol/kernel, node:fs | rewrite | F1 | ok |
| `packages/host/src/cli-doctor.ts:1-224` | omni | openshell | cli-board.ts, cli.ts, forge/github/errors.ts, forge/open.ts, observe.ts, plugin/index.ts!, review/open-code-review.ts!, runtime/types.ts, tracepatrol/redact.ts | @omnipatrol/config, @omnipatrol/kernel, node:fs | rewrite | F1 | ok |
| `packages/host/src/cli-show.ts:1-86` | omni | - | cli.ts, store/store.ts, view/card.ts!, view/types.ts! | @omnipatrol/config | rewrite | F1 | ok |
| `packages/host/src/cli.ts:1-524` | omni | openshell | cli-board.ts, cli-doctor.ts, cli-show.ts, cli-stats.ts!, contextpatrol/client.ts!, forge/open.ts, forge/ports.ts, improve/runs.ts!, maintenance.ts!, observe.ts, openshell/runtime.ts!, reconcile/loop.ts, review/codex-github.ts!, review/open-code-review.ts!, runtime/types.ts, store/native-issues.ts, store/rows.ts, store/store.ts, tracepatrol/open.ts!, tracepatrol/redact.ts, tracepatrol/types.ts! | @omnipatrol/config, @omnipatrol/kernel, node:fs, node:path | rewrite | F1 | ok |
| `packages/host/src/fitness.test.ts:1-23` | omni | - | - | node:fs, node:path | port | F1 | ok |
| `packages/host/src/forge/forgejo/client.test.ts:1-95` | omni | network | forge/forgejo/client.ts! | @omnipatrol/config | do not bring | - | ok |
| `packages/host/src/forge/forgejo/client.ts:1-367` | omni | - | forge/github/errors.ts, forge/github/graphql.ts, forge/github/http.ts, forge/ports.ts, git/fetch-commits.ts | @omnipatrol/config, @omnipatrol/kernel | do not bring | - | ok |
| `packages/host/src/forge/github/client.test.ts:1-251` | omni | network, github | forge/github/client.ts, forge/github/errors.ts, forge/github/project.ts! | - | rewrite | F4 | ok |
| `packages/host/src/forge/github/client.ts:1-398` | omni | network, github | forge/github/errors.ts, forge/github/graphql.ts, forge/github/http.ts, forge/ports.ts, git/fetch-commits.ts | @omnipatrol/kernel | port | F4 | ok |
| `packages/host/src/forge/github/errors.ts:1-33` | omni | network, github | - | - | rewrite | F1, F4 | ok |
| `packages/host/src/forge/github/graphql.ts:1-38` | omni | - | forge/github/errors.ts, forge/github/http.ts, tracepatrol/redact.ts | - | port | F4 | ok |
| `packages/host/src/forge/github/http.ts:1-134` | omni | - | forge/github/errors.ts, tracepatrol/redact.ts | node:crypto | port | F4 | ok |
| `packages/host/src/forge/github/project.ts:1-196` | omni | - | forge/github/errors.ts, forge/github/graphql.ts, forge/github/http.ts, forge/ports.ts | - | do not bring | - | ok |
| `packages/host/src/forge/local/code.ts:1-211` | omni | - | forge/github/errors.ts, forge/ports.ts, git/fetch-commits.ts, git/publisher.ts, reconcile/ports.ts, runtime/types.ts, store/store.ts | @omnipatrol/config, @omnipatrol/kernel | port | F1 | ok |
| `packages/host/src/forge/open.ts:1-213` | omni | github | forge/forgejo/client.ts!, forge/github/client.ts!, forge/github/errors.ts, forge/github/http.ts!, forge/github/project.ts!, forge/local/code.ts, forge/ports.ts, git/publisher.ts, reconcile/context.ts, runtime/types.ts, store/native-issues.ts, store/store.ts | @omnipatrol/config, node:path | rewrite | F1, F4 | ok |
| `packages/host/src/forge/ports.ts:1-135` | omni | - | - | @omnipatrol/kernel | port | F1 | ok |
| `packages/host/src/git/fetch-commits.test.ts:1-54` | omni | process, network | git/fetch-commits.ts | node:fs, node:os, node:path | port | F1, F4 | ok |
| `packages/host/src/git/fetch-commits.ts:1-104` | omni | process, network | tracepatrol/redact.ts | node:fs, node:os, node:path | port | F1, F4 | ok |
| `packages/host/src/git/instructions.ts:1-32` | omni | - | git/publisher.ts | - | port | F1, F4 | ok |
| `packages/host/src/git/publisher.ts:1-478` | omni | process, network, github | contextpatrol/contract/protocol.ts!, forge/github/errors.ts, forge/ports.ts, git/instructions.ts, reconcile/ports.ts, reconcile/trace.ts, tracepatrol/redact.ts | @omnipatrol/kernel, node:child_process, node:fs, node:os, node:path | rewrite | F1, F4 | ok |
| `packages/host/src/harness/agy/index.ts:1-155` | omni | - | harness/quota.ts, harness/tools.ts, harness/types.ts | - | port | F3 | ok |
| `packages/host/src/harness/claude/cache.test.ts:1-14` | omni | - | harness/index.ts | node:fs, node:path | port | F1 | ok |
| `packages/host/src/harness/claude/index.ts:1-130` | omni | - | harness/quota.ts!, harness/tools.ts, harness/types.ts | - | rewrite | F1, F3 | ok |
| `packages/host/src/harness/codex/index.ts:1-136` | omni | - | harness/quota.ts, harness/tools.ts, harness/types.ts | - | port | F3 | ok |
| `packages/host/src/harness/disabled.ts:1-51` | omni | - | harness/types.ts | - | port | F1 | ok |
| `packages/host/src/harness/fixtures/agy.jsonl:1-6` | omni | - | - | - | port | F3 | ok |
| `packages/host/src/harness/fixtures/claude.jsonl:1-6` | omni | - | - | - | port | F1 | ok |
| `packages/host/src/harness/fixtures/codex-quota.jsonl:1-9` | omni | - | - | - | port | F3 | ok |
| `packages/host/src/harness/fixtures/codex.jsonl:1-12` | omni | - | - | - | port | F3 | ok |
| `packages/host/src/harness/fixtures/grok.jsonl:1-5` | omni | - | - | - | port | F3 | ok |
| `packages/host/src/harness/fixtures/opencode.jsonl:1-5` | omni | - | - | - | port | F3 | ok |
| `packages/host/src/harness/fixtures/pi.jsonl:1-52` | omni | - | - | - | port | F3 | ok |
| `packages/host/src/harness/grok/index.ts:1-126` | omni | - | harness/quota.ts, harness/tools.ts, harness/types.ts | - | port | F3 | ok |
| `packages/host/src/harness/harness.test.ts:1-587` | omni | - | harness/index.ts, harness/types.ts | node:fs, node:path | port | F3 | ok |
| `packages/host/src/harness/index.ts:1-28` | omni | - | harness/agy/index.ts!, harness/claude/index.ts, harness/codex/index.ts!, harness/disabled.ts, harness/grok/index.ts!, harness/opencode/index.ts!, harness/pi/index.ts!, harness/quota.ts!, harness/types.ts | - | rewrite | F1, F3 | ok |
| `packages/host/src/harness/opencode/index.ts:1-108` | omni | network | harness/quota.ts, harness/tools.ts, harness/types.ts | - | port | F3 | ok |
| `packages/host/src/harness/pi/index.ts:1-131` | omni | network | harness/quota.ts, harness/tools.ts, harness/types.ts | - | port | F3 | ok |
| `packages/host/src/harness/quota.ts:1-69` | omni | - | harness/types.ts | - | port | F3 | ok |
| `packages/host/src/harness/tools.ts:1-51` | omni | - | harness/types.ts | - | port | F1 | ok |
| `packages/host/src/harness/types.ts:1-90` | omni | - | - | - | port | F1 | ok |
| `packages/host/src/improve/gate.ts:1-116` | omni | network | git/publisher.ts, improve/result.ts, reconcile/context.ts, store/improve.ts | node:fs, node:os, node:path | port | F2, F3 | ok |
| `packages/host/src/improve/inputs.ts:1-148` | omni | - | reconcile/context.ts, store/improve.ts | @omnipatrol/kernel | port | F2, F3 | ok |
| `packages/host/src/improve/publish.ts:1-86` | omni | network, github | improve/result.ts, plugin/identity.ts, reconcile/context.ts, store/improve.ts, store/native-issues.ts | - | rewrite | F2, F3, F4 | ok |
| `packages/host/src/improve/result.ts:1-47` | omni | - | - | zod | port | F2, F3 | ok |
| `packages/host/src/improve/run.ts:1-272` | omni | - | forge/open.ts, harness/types.ts, improve/gate.ts, improve/inputs.ts, improve/publish.ts, improve/result.ts, improve/trigger.ts, plugin/index.ts, plugin/task.ts, reconcile/context.ts, reconcile/events.ts, runtime/types.ts, store/improve.ts, tracepatrol/traces.ts! | @omnipatrol/kernel, zod | rewrite | F2, F3 | ok |
| `packages/host/src/improve/runs.ts:1-121` | omni | - | reconcile/context.ts, store/improve.ts, store/store.ts | @omnipatrol/config | port | F2, F3 | ok |
| `packages/host/src/improve/trigger.ts:1-48` | omni | - | improve/runs.ts, reconcile/context.ts, store/improve.ts | @omnipatrol/kernel | port | F2, F3 | ok |
| `packages/host/src/index.ts:1-136` | omni | openshell, github | cli-board.ts, cli-doctor.ts, cli.ts, forge/github/client.ts!, forge/github/errors.ts, forge/github/http.ts!, forge/github/project.ts!, forge/ports.ts, git/publisher.ts, harness/index.ts, log.ts, maintenance.ts!, openshell/follow.ts!, openshell/open.ts!, openshell/runtime.ts!, plugin/index.ts!, reconcile/events.ts, reconcile/loop.ts, reconcile/ports.ts, runtime/disabled.ts, runtime/types.ts, stats.ts!, store/improve.ts!, store/pull-reviews.ts!, store/request-writer.ts, store/rows.ts, store/store.ts, tracepatrol/evaluations.ts!, tracepatrol/exporter.ts!, tracepatrol/mcp.ts!, tracepatrol/memory-records.ts!, tracepatrol/open.ts!, tracepatrol/redact.ts, tracepatrol/scope.ts!, tracepatrol/session.ts!, tracepatrol/traces.ts!, tracepatrol/types.ts!, view/card.ts!, view/deploy.ts!, view/proposals.ts!, view/types.ts!, view/verdict.ts! | @omnipatrol/config, @omnipatrol/kernel | rewrite | F1 | ok |
| `packages/host/src/live/harness.live.test.ts:1-71` | omni | openshell | harness/index.ts, live/support.ts, openshell/runtime.ts!, reconcile/events.ts, runtime/types.ts | node:path | rewrite | F6 | ok |
| `packages/host/src/live/openshell.live.test.ts:1-88` | omni | openshell | harness/index.ts, live/support.ts, openshell/runtime.ts!, reconcile/events.ts, runtime/types.ts | node:path | do not bring | F6 | ok |
| `packages/host/src/live/support.ts:1-31` | omni | - | - | @omnipatrol/config, node:path | port | F1 | ok |
| `packages/host/src/observe.ts:1-79` | omni | - | log.ts, tracepatrol/destinations.ts!, tracepatrol/exporter.ts!, tracepatrol/mcp.ts!, tracepatrol/open.ts!, tracepatrol/session.ts! | @omnipatrol/config | rewrite | F1, F7 | ok |
| `packages/host/src/openshell/follow.test.ts:1-19` | omni | - | openshell/follow.ts! | node:fs, node:os, node:path | do not bring | F6 | ok |
| `packages/host/src/openshell/follow.ts:1-52` | omni | process | - | - | do not bring | F6 | ok |
| `packages/host/src/openshell/open.ts:1-15` | omni | openshell | openshell/runtime.ts!, runtime/disabled.ts, runtime/types.ts | - | do not bring | F6 | ok |
| `packages/host/src/openshell/runtime.test.ts:1-66` | omni | openshell | openshell/open.ts!, openshell/runtime.ts!, runtime/types.ts | - | do not bring | F6 | ok |
| `packages/host/src/openshell/runtime.ts:1-370` | omni | process, network, openshell, github | runtime/types.ts, tracepatrol/redact.ts | @omnipatrol/kernel, node:fs, node:os, node:path | do not bring | F6 | ok |
| `packages/host/src/plugin/frontmatter.ts:1-10` | omni | - | - | yaml | port | F2 | ok |
| `packages/host/src/plugin/identity.ts:1-52` | omni | - | - | @omnipatrol/kernel | port | F2 | ok |
| `packages/host/src/plugin/index.ts:1-106` | omni | - | plugin/identity.ts, plugin/load.ts, plugin/skills-used.ts, plugin/task.ts | @omnipatrol/config, @omnipatrol/kernel | port | F2 | ok |
| `packages/host/src/plugin/load.ts:1-121` | omni | - | plugin/validate.ts | @omnipatrol/config, node:fs, node:path | port | F2 | ok |
| `packages/host/src/plugin/skills-used.ts:1-17` | omni | - | - | - | port | F2 | ok |
| `packages/host/src/plugin/task.test.ts:1-43` | omni | - | plugin/index.ts, plugin/task.ts | @omnipatrol/kernel | port | F2 | ok |
| `packages/host/src/plugin/task.ts:1-79` | omni | - | plugin/index.ts, runtime/types.ts | @omnipatrol/kernel | port | F2 | ok |
| `packages/host/src/plugin/validate.ts:1-47` | omni | - | plugin/frontmatter.ts | @omnipatrol/config, zod | port | F2 | ok |
| `packages/host/src/reconcile/board.ts:1-213` | omni | - | forge/ports.ts, reconcile/ci-memory.ts!, reconcile/context.ts, reconcile/outbox.ts, reconcile/selection.ts, reconcile/turn.ts, store/rows.ts | @omnipatrol/kernel | rewrite | F1, F7 | ok |
| `packages/host/src/reconcile/ci-memory.ts:1-107` | omni | - | forge/ports.ts, reconcile/context.ts, reconcile/outbox.ts, store/rows.ts | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/host/src/reconcile/commands.ts:1-43` | omni | - | forge/ports.ts, improve/trigger.ts!, reconcile/context.ts, reconcile/operator.ts | @omnipatrol/kernel | rewrite | F1, F2, F3 | ok |
| `packages/host/src/reconcile/context.test.ts:1-35` | omni | - | log.ts, reconcile/context.ts | - | rewrite | F1, F2, F4, F7 | ok |
| `packages/host/src/reconcile/context.ts:1-330` | omni | - | contextpatrol/client.ts!, forge/github/errors.ts, forge/ports.ts, harness/types.ts, log.ts, plugin/index.ts!, reconcile/events.ts, reconcile/ports.ts, review/port.ts!, runtime/types.ts, store/improve.ts!, store/rows.ts, store/store.ts, tracepatrol/open.ts!, tracepatrol/provider.ts!, tracepatrol/redact.ts, tracepatrol/traces.ts! | @omnipatrol/config, @omnipatrol/kernel, node:crypto | rewrite | F1, F2, F4, F7 | ok |
| `packages/host/src/reconcile/events.ts:1-157` | omni | - | harness/types.ts, runtime/types.ts, store/rows.ts, store/store.ts, tracepatrol/redact.ts | @omnipatrol/kernel | rewrite | F1, F3 | ok |
| `packages/host/src/reconcile/handoff.ts:1-84` | omni | - | plugin/index.ts!, reconcile/context.ts, store/plan-context.ts!, store/rows.ts, tracepatrol/redact.ts | @omnipatrol/kernel | rewrite | F1, F2, F3, F7 | ok |
| `packages/host/src/reconcile/loop.ts:1-215` | omni | - | contextpatrol/client.ts!, forge/github/errors.ts, forge/ports.ts, harness/index.ts, harness/types.ts, improve/run.ts!, improve/runs.ts!, log.ts, maintenance.ts!, reconcile/board.ts, reconcile/ci-memory.ts!, reconcile/commands.ts, reconcile/context.ts, reconcile/deploy.ts!, reconcile/discover.ts!, reconcile/events.ts, reconcile/mirror.ts!, reconcile/operator.ts, reconcile/outbox.ts, reconcile/ports.ts, reconcile/requests.ts, reconcile/round.ts, reconcile/timing.ts, reconcile/turn.ts, review/port.ts!, review/pull-reviews.ts!, runtime/types.ts, store/rows.ts, store/store.ts, tracepatrol/open.ts!, tracepatrol/redact.ts | @omnipatrol/config, @omnipatrol/kernel | rewrite | F1, F2, F3, F4, F7, F8 | ok |
| `packages/host/src/reconcile/memory-input.ts:1-85` | omni | - | reconcile/context.ts, store/plan-context.ts, store/rows.ts, tracepatrol/mcp.ts! | - | do not bring | F7 | ok |
| `packages/host/src/reconcile/operator.ts:1-224` | omni | - | forge/ports.ts, reconcile/board.ts, reconcile/context.ts, reconcile/deploy.ts!, reconcile/outbox.ts, reconcile/selection.ts, reconcile/turn.ts, review/fix.ts!, review/pull-reviews.ts!, store/native-issues.ts, store/rows.ts | @omnipatrol/kernel | rewrite | F1, F4 | ok |
| `packages/host/src/reconcile/outbox.ts:1-412` | omni | - | forge/github/errors.ts, forge/open.ts, plugin/index.ts!, reconcile/build-quota.ts!, reconcile/context.ts, reconcile/ports.ts, reconcile/trace.ts, store/board.ts, store/native-issues.ts, store/rows.ts, store/store.ts, tracepatrol/mcp.ts!, tracepatrol/redact.ts, tracepatrol/types.ts! | @omnipatrol/kernel | rewrite | F1, F2, F7 | ok |
| `packages/host/src/reconcile/ports.ts:1-66` | omni | - | - | - | rewrite | F1, F3 | ok |
| `packages/host/src/reconcile/repo-instructions.ts:1-38` | omni | - | git/instructions.ts, reconcile/context.ts, store/plan-context.ts!, store/rows.ts | - | rewrite | F1, F7 | ok |
| `packages/host/src/reconcile/requests.ts:1-103` | omni | - | improve/runs.ts!, reconcile/board.ts, reconcile/context.ts, reconcile/operator.ts, store/native-issues.ts, store/requests.ts, store/rows.ts | @omnipatrol/kernel | rewrite | F1, F2, F3 | ok |
| `packages/host/src/reconcile/round.ts:1-402` | omni | - | plugin/index.ts!, reconcile/board.ts, reconcile/build-quota.ts!, reconcile/context.ts, reconcile/handoff.ts, reconcile/memory-input.ts!, reconcile/outbox.ts, reconcile/repo-instructions.ts, reconcile/selection.ts, reconcile/step-context.ts!, reconcile/turn.ts, store/build-quota.ts!, store/rows.ts | @omnipatrol/kernel, node:fs | rewrite | F1, F2, F3, F7 | ok |
| `packages/host/src/reconcile/selection.ts:1-351` | omni | - | reconcile/board.ts, reconcile/context.ts, reconcile/outbox.ts, reconcile/ports.ts, reconcile/trace.ts, store/native-issues.ts, store/rows.ts | @omnipatrol/kernel | rewrite | F1, F3 | ok |
| `packages/host/src/reconcile/timing.ts:1-50` | omni | - | log.ts | - | rewrite | F1, F3 | ok |
| `packages/host/src/reconcile/trace.ts:1-145` | omni | - | - | - | port | F1 | ok |
| `packages/host/src/reconcile/turn.ts:1-538` | omni | - | forge/open.ts, plugin/index.ts!, reconcile/context.ts, reconcile/outbox.ts, reconcile/ports.ts, reconcile/selection.ts, runtime/types.ts, store/rows.ts, tracepatrol/redact.ts | @omnipatrol/kernel | rewrite | F1, F2 | ok |
| `packages/host/src/runtime/disabled.ts:1-68` | omni | - | runtime/types.ts | - | port | F1 | ok |
| `packages/host/src/runtime/types.ts:1-76` | omni | - | - | - | port | F1 | ok |
| `packages/host/src/stats-memory.ts:1-130` | omni | - | store/rows.ts, store/store.ts | @omnipatrol/kernel | port | F5 | ok |
| `packages/host/src/store/board.ts:1-326` | omni | - | store/columns.ts, store/context.ts, store/db.ts, store/rows.ts | @omnipatrol/kernel | rewrite | F1 | ok |
| `packages/host/src/store/build-quota.ts:1-104` | omni | - | store/board.ts, store/columns.ts, store/context.ts, store/db.ts, store/flow.ts, store/rows.ts | @omnipatrol/kernel | rewrite | F3 | ok |
| `packages/host/src/store/columns.ts:1-42` | omni | - | - | - | rewrite | F1 | ok |
| `packages/host/src/store/context.ts:1-17` | omni | - | store/db.ts, store/rows.ts | - | rewrite | F1 | ok |
| `packages/host/src/store/db.ts:1-86` | omni | postgres | - | bun, node:async_hooks | rewrite | F1 | ok |
| `packages/host/src/store/deploys.ts:1-96` | omni | - | store/columns.ts, store/context.ts, store/db.ts | - | rewrite | F4 | ok |
| `packages/host/src/store/fields.ts:1-31` | omni | - | store/rows.ts | - | rewrite | F1 | ok |
| `packages/host/src/store/flow.ts:1-430` | omni | - | store/columns.ts, store/context.ts, store/db.ts, store/rows.ts | @omnipatrol/kernel, node:crypto | rewrite | F1, F7 | ok |
| `packages/host/src/store/improve.ts:1-146` | omni | - | store/columns.ts, store/context.ts, store/db.ts | - | rewrite | F2, F3 | ok |
| `packages/host/src/store/lock.ts:1-25` | omni | - | store/rows.ts | - | rewrite | F1 | ok |
| `packages/host/src/store/mappers.ts:1-30` | omni | - | store/db.ts, store/rows.ts | - | rewrite | F1 | ok |
| `packages/host/src/store/meta.ts:1-29` | omni | - | store/db.ts | - | rewrite | F1 | ok |
| `packages/host/src/store/migrate-cli.ts:1-21` | omni | - | store/db.ts, store/migrate.ts | @omnipatrol/config | rewrite | F1 | ok |
| `packages/host/src/store/migrate.ts:1-19` | omni | postgres | contract/database/migrate.ts! | bun, node:fs, node:path | rewrite | F1 | ok |
| `packages/host/src/store/migrations/0001_init.sql:1-394` | omni | - | - | - | rewrite | F1 | ok |
| `packages/host/src/store/native-issues.ts:1-136` | omni | network, github | forge/github/errors.ts, store/columns.ts, store/rows.ts, store/store.ts | @omnipatrol/config, node:crypto | rewrite | F1 | ok |
| `packages/host/src/store/plan-context.ts:1-69` | omni | - | store/context.ts, store/rows.ts | - | rewrite | F7 | ok |
| `packages/host/src/store/pull-reviews.ts:1-115` | omni | - | store/columns.ts, store/context.ts, store/db.ts | - | rewrite | F4 | ok |
| `packages/host/src/store/readonly.test.ts:1-124` | omni | postgres | contract/database/testing.ts!, store/db.ts, store/readonly.ts, store/rows.ts, store/store.ts | @omnipatrol/kernel | rewrite | F1 | ok |
| `packages/host/src/store/readonly.ts:1-42` | omni | - | contract/redact/redact.ts, store/db.ts, store/migrate.ts, store/rows.ts, store/store.ts | - | rewrite | F1 | ok |
| `packages/host/src/store/request-writer.ts:1-44` | omni | - | store/db.ts | @omnipatrol/kernel | rewrite | F1 | ok |
| `packages/host/src/store/requests.ts:1-26` | omni | - | store/db.ts, store/rows.ts | - | rewrite | F1 | ok |
| `packages/host/src/store/rows.ts:1-435` | omni | - | store/db.ts | @omnipatrol/kernel, node:crypto | rewrite | F1 | ok |
| `packages/host/src/store/sql.ts:1-17` | omni | - | - | - | rewrite | F1 | ok |
| `packages/host/src/store/store.test.ts:1-515` | omni | postgres | contract/database/testing.ts!, store/db.ts, store/rows.ts, store/store.ts | @omnipatrol/kernel | rewrite | F1, F3, F7 | ok |
| `packages/host/src/store/store.ts:1-600` | omni | - | store/board.ts, store/build-quota.ts!, store/columns.ts, store/context.ts, store/db.ts, store/fields.ts, store/flow.ts, store/lock.ts, store/mappers.ts, store/meta.ts, store/migrate.ts, store/native-issues.ts, store/readonly.ts, store/request-writer.ts, store/rows.ts, store/sql.ts | @omnipatrol/kernel | rewrite | F1 | ok |
| `packages/host/src/store/view-queries.ts:1-160` | omni | - | store/board.ts, store/columns.ts, store/context.ts, store/db.ts, store/deploys.ts, store/rows.ts | - | rewrite | F5 | ok |
| `packages/host/src/tracepatrol/destinations.test.ts:1-162` | omni | network | observe.ts, tracepatrol/destinations.ts!, tracepatrol/open.ts!, tracepatrol/types.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/destinations.ts:1-83` | omni | - | - | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/evaluations.ts:1-70` | omni | - | tracepatrol/otlp.ts!, tracepatrol/redact.ts, tracepatrol/session.ts!, tracepatrol/traces.ts!, tracepatrol/types.ts! | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/exporter.test.ts:1-854` | omni | network | tracepatrol/destinations.ts!, tracepatrol/exporter.ts!, tracepatrol/open.ts!, tracepatrol/scope.ts!, tracepatrol/session.ts!, tracepatrol/traces.ts!, tracepatrol/types.ts! | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/exporter.ts:1-335` | omni | - | log.ts, tracepatrol/destinations.ts!, tracepatrol/evaluations.ts!, tracepatrol/metrics.ts!, tracepatrol/otlp.ts!, tracepatrol/redact.ts, tracepatrol/scope.ts!, tracepatrol/traces.ts!, tracepatrol/types.ts! | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/live.test.ts:1-156` | omni | - | tracepatrol/destinations.ts!, tracepatrol/exporter.ts!, tracepatrol/mcp.ts!, tracepatrol/types.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/mcp.test.ts:1-308` | omni | network | tracepatrol/mcp.ts!, tracepatrol/open.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/mcp.ts:1-270` | omni | - | tracepatrol/destinations.ts!, tracepatrol/memory-records.ts!, tracepatrol/otlp.ts!, tracepatrol/redact.ts, tracepatrol/scope.ts!, tracepatrol/session.ts!, tracepatrol/types.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/memory-records.ts:1-95` | omni | - | tracepatrol/otlp.ts!, tracepatrol/redact.ts, tracepatrol/session.ts!, tracepatrol/types.ts! | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/metrics.test.ts:1-230` | omni | - | tracepatrol/metrics.ts!, tracepatrol/types.ts! | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/metrics.ts:1-216` | omni | - | tracepatrol/otlp.ts!, tracepatrol/provider.ts!, tracepatrol/traces.ts!, tracepatrol/types.ts! | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/neutrality.test.ts:1-85` | omni | - | tracepatrol/evaluations.ts!, tracepatrol/memory-records.ts!, tracepatrol/metrics.ts!, tracepatrol/traces.ts!, tracepatrol/types.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/open.ts:1-79` | omni | - | tracepatrol/destinations.ts!, tracepatrol/exporter.ts!, tracepatrol/mcp.ts!, tracepatrol/types.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/otlp.ts:1-85` | omni | - | - | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/provider.test.ts:1-22` | omni | - | tracepatrol/provider.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/provider.ts:1-19` | omni | - | - | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/redact.ts:1-5` | omni | - | contract/redact/redact.ts | - | rewrite | F0 | ok |
| `packages/host/src/tracepatrol/scope.test.ts:1-34` | omni | - | tracepatrol/scope.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/scope.ts:1-19` | omni | - | - | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/session.test.ts:1-98` | omni | - | log.ts, tracepatrol/evaluations.ts!, tracepatrol/memory-records.ts!, tracepatrol/otlp.ts!, tracepatrol/session.ts!, tracepatrol/traces.ts!, tracepatrol/types.ts! | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/session.ts:1-8` | omni | - | - | - | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/traces.ts:1-404` | omni | - | harness/index.ts, harness/types.ts, tracepatrol/otlp.ts!, tracepatrol/provider.ts!, tracepatrol/redact.ts, tracepatrol/session.ts!, tracepatrol/types.ts! | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/host/src/tracepatrol/types.ts:1-112` | omni | - | tracepatrol/session.ts! | @omnipatrol/kernel | do not bring | F7 | ok |
| `packages/kernel/src/commands.test.ts:1-181` | omni | - | commands.ts | - | port | F1 | ok |
| `packages/kernel/src/commands.ts:1-117` | omni | - | - | - | port | F1 | ok |
| `packages/kernel/src/contracts.test.ts:1-319` | omni | - | contracts.ts | - | port | F1 | ok |
| `packages/kernel/src/contracts.ts:1-462` | omni | - | - | node:crypto, zod | port | F1 | ok |
| `packages/kernel/src/fitness.test.ts:1-23` | omni | - | - | node:fs, node:path | port | F1 | ok |
| `packages/kernel/src/gates.ts:1-124` | omni | - | rubrics.ts! | - | rewrite | F1, F3 | ok |
| `packages/kernel/src/index.ts:1-89` | omni | - | commands.ts, contracts.ts, gates.ts, problems.ts!, rounds.ts, rubrics.ts!, scheduler.ts, scoring.ts!, workflow.ts | - | rewrite | F1 | ok |
| `packages/kernel/src/problems.test.ts:1-34` | omni | - | problems.ts | - | port | F2 | ok |
| `packages/kernel/src/problems.ts:1-69` | omni | - | - | - | port | F2 | ok |
| `packages/kernel/src/rounds.test.ts:1-129` | omni | - | rounds.ts | - | port | F1 | ok |
| `packages/kernel/src/rounds.ts:1-156` | omni | - | contracts.ts, workflow.ts | - | port | F1 | ok |
| `packages/kernel/src/scheduler.test.ts:1-23` | omni | - | scheduler.ts | - | port | F1 | ok |
| `packages/kernel/src/scheduler.ts:1-30` | omni | - | - | - | port | F1 | ok |
| `packages/kernel/src/schemas-cli.ts:1-11` | omni | - | schemas.ts | node:fs, node:path | port | F1 | ok |
| `packages/kernel/src/schemas.test.ts:1-12` | omni | - | schemas.ts | node:fs, node:path | port | F1 | ok |
| `packages/kernel/src/schemas.ts:1-16` | omni | - | contracts.ts | zod | port | F1 | ok |
| `packages/kernel/src/workflow.test.ts:1-93` | omni | - | contracts.ts, workflow.ts | - | port | F1 | ok |
| `packages/kernel/src/workflow.ts:1-77` | omni | - | contracts.ts | - | port | F1 | ok |
| `packages/testing/contract/memory.json:1-122` | omni | - | - | - | port | F7 | ok |
| `packages/testing/fixtures/suite/py-api/app/store.py:1-5` | omni | - | - | - | port | F7 | ok |
| `packages/testing/fixtures/suite/ts-web/src/store.ts:1-4` | omni | - | - | - | port | F7 | ok |
| `packages/testing/src/cli-show.test.ts:1-338` | omni | - | db.ts, store/db.ts, world.ts | @omnipatrol/host, @omnipatrol/kernel, node:path | port | F1 | ok |
| `packages/testing/src/cli.test.ts:1-865` | omni | network, openshell | db.ts, fakes/memory.ts!, fakes/runtime.ts, world.ts | @omnipatrol/config, @omnipatrol/host, node:fs, node:os, node:path | rewrite | F1, F7 | ok |
| `packages/testing/src/crash.test.ts:1-141` | omni | - | fakes/runtime.ts, world.ts | @omnipatrol/host | rewrite | F1, F3 | ok |
| `packages/testing/src/db.ts:1-66` | omni | postgres | contract/database/testing.ts!, store/db.ts, store/store.ts | - | rewrite | F1 | ok |
| `packages/testing/src/deploys-store.test.ts:1-79` | omni | - | db.ts, store/deploys.ts, store/migrate.ts, store/store.ts | - | port | F4 | ok |
| `packages/testing/src/fakes/memory.ts:1-39` | omni | - | - | @omnipatrol/host | port | F7 | ok |
| `packages/testing/src/fakes/runtime.ts:1-486` | omni | - | - | @omnipatrol/host, @omnipatrol/kernel, yaml | port | F1 | ok |
| `packages/testing/src/fitness.test.ts:1-89` | omni | process | scripts/check-secrets.ts! | node:fs, node:path | rewrite | F1 | ok |
| `packages/testing/src/flow.test.ts:1-623` | omni | - | fakes/runtime.ts, world.ts | @omnipatrol/host, node:fs | rewrite | F1, F4 | ok |
| `packages/testing/src/forge-contract.test.ts:1-262` | omni | process, git, network, github | fakes/github.ts!, fakes/runtime.ts, forge/forgejo/client.ts!, forge/github/client.ts!, forge/local/code.ts, world.ts | @omnipatrol/host, node:child_process, node:fs, node:os, node:path | rewrite | F1, F4 | ok |
| `packages/testing/src/handoff.test.ts:1-140` | omni | - | fakes/memory.ts!, fakes/runtime.ts, reconcile/handoff.ts, world.ts | - | rewrite | F1, F3 | ok |
| `packages/testing/src/improve-gate.test.ts:1-412` | omni | process, git, network, github | git/fetch-commits.ts, improve/gate.ts, improve/inputs.ts, improve/publish.ts, improve/result.ts, improve/runs.ts, stats.ts!, store/db.ts, store/improve.ts, store/native-issues.ts, world.ts | node:child_process, node:fs, node:os, node:path | rewrite | F2 | ok |
| `packages/testing/src/improve-run.test.ts:1-247` | omni | - | fakes/runtime.ts, improve/inputs.ts, improve/result.ts, improve/runs.ts, store/improve.ts, world.ts | @omnipatrol/host | port | F2 | ok |
| `packages/testing/src/intervention.test.ts:1-345` | omni | - | fakes/github.ts!, fakes/runtime.ts, world.ts | - | rewrite | F1, F4 | ok |
| `packages/testing/src/keys.test.ts:1-17` | omni | process | - | node:fs, node:path | port | F1 | ok |
| `packages/testing/src/manifest.test.ts:1-93` | omni | - | contract/module/manifest.ts | node:fs, node:path | port | F2 | ok |
| `packages/testing/src/memory-input.test.ts:1-178` | omni | network | fakes/memory.ts, reconcile/memory-input.ts!, world.ts | @omnipatrol/host | rewrite | F7 | ok |
| `packages/testing/src/memory.test.ts:1-157` | omni | - | fakes/memory.ts, fakes/runtime.ts, world.ts | - | port | F7 | ok |
| `packages/testing/src/native-issues.test.ts:1-193` | omni | process, git, network, openshell, github | cli.ts, db.ts, fakes/runtime.ts, forge/github/client.ts!, forge/open.ts, store/native-issues.ts, world.ts | @omnipatrol/config, @omnipatrol/host, node:child_process, node:fs, node:path, yaml | rewrite | F1, F4 | ok |
| `packages/testing/src/neutral.test.ts:1-36` | omni | - | - | node:fs, node:path | port | F2 | ok |
| `packages/testing/src/no-integrations.test.ts:1-46` | omni | - | world.ts | node:fs, node:path, yaml | port | F1 | ok |
| `packages/testing/src/no-legacy.test.ts:1-71` | omni | process, git | - | node:child_process, node:fs, node:path | port | F1 | ok |
| `packages/testing/src/one-candidate.test.ts:1-126` | omni | - | fakes/runtime.ts, world.ts | node:fs | rewrite | F1, F3 | ok |
| `packages/testing/src/operator.test.ts:1-102` | omni | process, git | cli-board.ts, store/native-issues.ts, world.ts | node:child_process, node:fs, node:os, node:path | rewrite | F1, F5 | ok |
| `packages/testing/src/plugin-task.test.ts:1-112` | omni | - | fakes/runtime.ts, plugin/index.ts, world.ts | @omnipatrol/config, @omnipatrol/host, @omnipatrol/kernel, node:path | port | F2 | ok |
| `packages/testing/src/plugin.test.ts:1-234` | omni | - | plugin/index.ts, plugin/validate.ts | @omnipatrol/config, node:fs, node:os, node:path | port | F2 | ok |
| `packages/testing/src/publish.test.ts:1-303` | omni | process, git | fakes/github.ts! | @omnipatrol/host, node:child_process, node:fs, node:os, node:path | rewrite | F1, F4 | ok |
| `packages/testing/src/repo-instructions.test.ts:1-143` | omni | process, git | plugin/index.ts!, reconcile/repo-instructions.ts, world.ts | @omnipatrol/config, @omnipatrol/kernel, node:child_process, node:fs, node:os, node:path | rewrite | F1, F2 | ok |
| `packages/testing/src/repos.test.ts:1-13` | omni | - | world.ts | - | port | F1 | ok |
| `packages/testing/src/requests.test.ts:1-82` | omni | - | world.ts | @omnipatrol/host | port | F1 | ok |
| `packages/testing/src/skills.test.ts:1-23` | omni | process | - | node:fs, node:os, node:path | port | F2 | ok |
| `packages/testing/src/world.ts:1-352` | omni | postgres, network, openshell | contextpatrol/client.ts!, contract/database/testing.ts!, db.ts, fakes/github.ts!, fakes/publisher.ts!, fakes/runtime.ts, forge/ports.ts | @omnipatrol/config, @omnipatrol/host, node:fs, node:os, node:path, yaml | rewrite | F1, F4, F7 | ok |
| `patrol.lock.json:1-7` | omni | - | - | - | rewrite | F1 | ok |
| `plugins/patrol-workflow/agents/analyst/AGENTS.md:1-26` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/agents/architect/AGENTS.md:1-27` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/agents/architecture-reviewer/AGENTS.md:1-35` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/agents/code-reviewer/AGENTS.md:1-35` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/agents/developer/AGENTS.md:1-30` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/agents/scout/AGENTS.md:1-41` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/agents/spec-reviewer/AGENTS.md:1-35` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/plugin.json:1-35` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/architecture-review/SKILL.md:1-16` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/code-review/SKILL.md:1-16` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/evidence/SKILL.md:1-18` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/implementation/SKILL.md:1-23` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/improvement-triage/SKILL.md:1-16` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/planning/SKILL.md:1-17` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/repository-conventions/SKILL.md:1-34` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/spec-review/SKILL.md:1-16` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/specification/SKILL.md:1-17` | omni | - | - | - | port | F2 | ok |
| `plugins/patrol-workflow/skills/test-strategy/SKILL.md:1-40` | omni | - | - | - | port | F2 | ok |
| `schemas/result.schema.json:1-314` | omni | - | - | - | port | F1 | ok |
| `schemas/task.schema.json:1-165` | omni | - | - | - | port | F1 | ok |
| `scripts/install/platform/runtime.test.ts:1-27` | omni | container | scripts/install/platform/runtime.ts, scripts/install/testing.ts | - | rewrite | F8 | ok |
| `scripts/install/platform/runtime.ts:1-44` | omni | container | contract/runtime/index.ts, scripts/install/exec.ts | node:os, node:path | rewrite | F8 | ok |
