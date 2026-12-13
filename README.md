# Patrol

Patrol is the orchestration core for development flows: personas, agents, parallel candidates, reviews and
decisions. It runs locally, exposes one API and is the only product with a UI; the extensions (omni, trace, context)
are independent.

The working rules, architecture and phases are in [AGENTS.md](AGENTS.md), [ARCHITECTURE.md](ARCHITECTURE.md) and
[PHASES.md](PHASES.md); the binding standards are in [docs/standards/STANDARDS.md](docs/standards/STANDARDS.md).

```sh
bun install
bun run check     # types, lint and tests
bun run patrol --help
```

The packages are `kernel` (pure flow), `orchestrator`, `platform` (config, logger, secrets, doctor, evidence) and
`testing` (the fake world and the guards); `apps/patrol` is the composition root. Packages export `src/index.ts`
directly: there is no build step. This repository is v1; the archived predecessor is v0.
