# Security

## Reporting a vulnerability

Report it privately through GitHub's
[private vulnerability reporting](https://github.com/patrolworks/patrol/security/advisories/new). Do not open a
public issue, and do not include secrets, tokens or machine data in the report.

## What Patrol treats as a security boundary

- **Secrets** never reach an argument, a log, a fixture, an error or the repository. A leak is fixed by rotation,
  not by deletion.
- **The API and the UI** bind to loopback and require authentication. A browser never talks to an extension.
- **Runtimes declare their isolation.**
  - The local runtime runs as `mode=local-trusted`, under the operator's uid. It can read what that uid reads, and
    third-party inputs are refused outside OpenShell.
  - That accepted threat, and its bounds, are in
    [ADR 0004](docs/adr/0004-runtimes-and-isolation.md#the-threat-this-accepts-same-uid-read-of-operator-secrets).
    A report that the local mode is silent or accepts third-party inputs is a vulnerability.
- **Sandboxes** receive no forge credential and no networked MCP.
- **Pull requests** run on hosted runners only. No self-hosted runner runs a public pull request.
