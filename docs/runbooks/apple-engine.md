# The Apple engine suite (F2, isolated and authorized)

The Apple engine runs only on the maintainer's Mac, never on a pull request or a fork.

- **Authorization:** the maintainer names one 40-hex SHA in `workflow_dispatch`; the job checks out that SHA.
- **Runner:** the self-hosted `patrol-apple` label, a dedicated user, a per-job namespace (`patrol-<run_id>`).
- **Self-test:** `container --version` and `container system status` run in the first 30 seconds; a failure stops
  the job before the suite.
- **Suite:** `PATROL_APPLE=1 bun test test/engine/apple.test.ts` — the same engine contract and reference cycle as
  the fake and Docker, against the local Apple layout.
- **No prune:** the job removes only the resources labelled with its namespace; it never runs a global prune, and a
  leftover fails the suite.
- **Evidence:** the suite prints the install digest, the `0600` endpoint mode, the health polls and the zero
  residue; the maintainer attaches the curated output to the phase record.
