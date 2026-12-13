# ADR 0005: The extension contract and the hub

- **Status:** accepted, 2026-12-13 (decisions D1, D2, D6 and D7 of the architecture vote, with their conditions)
- **Deciders:** the maintainer; voted by claude, codex, agy and ds

## Context

Each extension is a product usable without Patrol, with its own native API. Patrol is one consumer. The contract
must let Patrol select and replace an extension without coupling the extensions to each other. It must also keep
the manifest from becoming "fields that grow". In v0 the contract was designed for a whole phase without a consumer,
and its first defect was an installation defect.

## Decision

1. **The native API is the product, and the manifest is the integration.**
   - Each extension keeps its API, versioning and standalone test.
   - A kind adapter in the extension's repository implements a Patrol kind on top of that API.
2. **The manifest, the hub rules:**
   - `offers` declares `{kind, name, version}`.
   - `uses` declares `{kind, name, version, cardinality: one | many, optional}`. It names a **kind, never an
     extension**, and the parser refuses an extension id.
   - Selection is explicit or refused (condition C6). A single candidate is never selected automatically, and an
     optional kind with no selection is absent. The selection is recorded, pinned per run, and shown by `doctor`.
     There is never a silent downgrade.
   - Resolved endpoints are injected through a `0600` read-only file. No extension discovers another's endpoint or
     credential.
   - An incompatible major version is refused, with both versions named.
3. **The proof comes before the package** (D7).
   - F2 proves the contract locally with a reference extension: a local OCI layout, zero pull, and the steps parse →
     negotiate → check → verify → load → create → health → record.
   - The proof is bounded to the shape above, and it does not block F1.
   - `@patrolworks/contract` is published, with its own semver, when the first external extension needs it.
     Extensions depend on it, never on a Patrol commit.
4. **The compatibility matrix:** Patrol `main` runs against the latest tag of each extension in CI. An integration
   milestone is a green matrix row, not a combined tag.
5. **The core store is SQLite** (D1).
   - WAL mode, behind a store port, with the daemon as its only writer; the CLI and the shell write through the API.
   - Security-atomic paths are one statement with a real concurrency test (A19).
   - `VACUUM INTO` backup with a restore test.
   - Extensions keep their own databases behind their APIs, and no tables are shared.
6. **Persona content** (D2) lives in this repository, under `content/personas`.
   - It carries its own version and digest, independent of the product tag, and the loader takes a bundle path. A
     persona promotion needs no core release.
   - It moves to its own package (`kind: content`) when a second consumer appears or its cadence diverges.
   - The canonicalization rule (sorted paths, LF, digest field excluded) is fixed at F2.
7. **The API exists from F1** (D6): loopback, a token, the Host allowlist and the exact `Origin`. The browser
   authentication (session, CSRF, throttle, doctor challenge) comes with the UI at F5.

## Consequences

- **Extensions are replaceable defaults:** Patrol works with zero extensions, and each one is selected explicitly.
- **The manifest stays small,** and every new field enters through a reviewed change to this ADR.
- **PostgreSQL appears only inside an extension** that chooses it.

## Alternatives rejected

- **PostgreSQL as the core store (B of D1).** It puts the engine, a TCP port, authentication and a volume rehearsal
  on the path of the first local run. v0 needed PostgreSQL only because modules shared a database.
- **A separate content package from day 1 (B of D2).** A fix, its Lesson and its persona change could no longer land
  in one pull request. The version and digest give the independence without the split.
- **Browser authentication only, later (B of D6).** It leaves an unauthenticated API from F1 to F5.
- **The package first, the proof later (B of D7).** Manifests would be born before any consumer tests them.
