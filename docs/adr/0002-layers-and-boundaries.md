# ADR 0002: Layers and boundaries

- **Status:** accepted, 2026-12-13 (decisions D10 and D14 of the architecture vote)
- **Deciders:** the maintainer; voted by claude, codex, agy and ds

## Context

Two earlier shapes failed to give a clear boundary:

- In the first implementation, every module pinned a commit of the base, so each base fix re-cut four repositories.
- In v0, the host was separated from the modules, but the product had no home for orchestration. A later proposal
  made the orchestrator an installable module of its own host.

The premise of this repository is that Patrol is the orchestration product, and that the other projects improve it
as independent extensions.

## Decision

1. **Patrol is one product in one repository, with one tag.** The orchestrator is Patrol itself, not a module.
2. **Layers and their direction:**

   ```text
   kernel ← orchestrator ← apps (patrol, shell)
   platform ← orchestrator
   contract ← orchestrator's extension client (and the extensions, from their own repositories)
   ```

   - `kernel` is pure: states, rounds, scoring, gates, rubrics and schemas, with no I/O.
   - `orchestrator` owns jobs, runs, the store, the runtime port, harness adapters, the publisher, the outbox,
     problems and the persona loader.
   - `platform` owns configuration, the logger, secrets, doctor, evidence, the engines, the supervisor and install.
   - `apps/shell` talks only to the API.
   - A CI guard fails any import against the direction.
3. **Extensions** (omni, tracepatrol, contextpatrol) are reached only through the contract and their native APIs.
   - They never import Patrol, and Patrol never imports them.
   - There is no extension-to-extension edge.
   - No extension discovers another's endpoint or credential.
4. **Only Patrol has a UI.**
   - The browser talks only to Patrol. Patrol calls the extension's native API and returns the typed envelope (BFF).
     No extension credential reaches the browser.
   - Patrol-to-extension control, live streaming and the BFF use typed HTTP/JSON with SSE.
   - MCP is an edge for external operators, tools and host-side queries. It is never the UI's control path and never
     runs inside a sandbox.
5. **No A2A in the v1 core** (D11). The omni turn protocol carries dispatch:
   envelope → detached run → event log → validated result → resume by `dispatch_key`. A2A may come later as an edge
   adapter, if a consumer asks.

## Consequences

- **The contract is smaller:** it serves extensions only, not the core.
- **Most of omni moves into Patrol** (ADR 0001). omni keeps the OpenShell runtime; if this is not written down, two
  orchestrators grow.
- **The import guard enters with the first code** and fails the build. Until then, the reviewer checks it.

## Alternatives rejected

- **The orchestrator as an installable module (B of D10).** It added a manifest and an installation path to the
  core, with no boundary gained.
- **Extensions with their own UI (B of D14).** That means many authentication surfaces, extension credentials in the
  browser and no single console.
- **A2A in the v1 core (B of D11).** It is an external protocol still at 0.x, on the critical path of the first local
  run.
