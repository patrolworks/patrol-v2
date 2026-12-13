# ARCHITECTURE.md — Patrol

Status: draft. This file is a skeleton; the architecture is to be written and approved before
the first code phase.

## What Patrol is

To be written.

## Layers

To be written. Planned shape:

- **host** — installation, supervision, engine (`docker` | `apple`), credentials, the module
  contract, diagnostics;
- **orchestrator** — the core module: jobs and runs, state, personas, dispatch, cancel and
  events; works alone with defaults;
- **modules** — extensions that implement a capability kind and are usable without Patrol.

## Contracts

To be written. Planned: the module manifest (`id`, `version`, `contract`, images by digest,
platforms, `offers`/`uses`), the capability kinds and their versioning, the telemetry
envelope, and where each schema lives.

## Repositories

To be written. Planned: `patrol` (host and orchestrator), and one repository per module
(`omni`, `tracepatrol`, `context`), each with its own public API and release cadence.

## Phases

To be written.

## Data, credentials and trust

To be written.

## Glossary

To be written.
