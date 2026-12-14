# Patrol

Patrol is the orchestration core for software development flows. A card becomes a brief, an approach, a set of
parallel candidates, a blind review and a deterministic decision, and only then a single pull request with the
evidence that names the commit it was built on. It runs on the operator's machine, exposes one HTTP/JSON API on
loopback, and is the only product of the family with a user interface: omni (execution runtime), tracepatrol
(telemetry and memory) and contextpatrol (documentation and codebase context) are independent extensions that Patrol
works without.

This repository is **v1**. The archived predecessor is **v0**: its code is cited in the standards and in the
inheritance map, never imported.

## Architecture in one paragraph

One repository holds four packages and one app. `packages/kernel` is the pure flow — states, rounds, gates, scoring
and the schemas — and imports nothing. `packages/orchestrator` runs the reconcile loop, the scheduler, the runtime
port, the harness adapters, the store and the publisher. `packages/platform` holds what talks to the machine:
configuration, the redacting logger, secrets, the doctor and the evidence. `packages/testing` holds the guard suites
and the fake world. `apps/patrol` is the composition root: the CLI and the daemon. Imports run
`kernel ← orchestrator ← apps` and `platform ← orchestrator`, and a CI check fails any import outside that
direction. The shell (F5) will talk only to the API.

- [ARCHITECTURE.md](ARCHITECTURE.md) — the layers, the flow, the runtimes, the store and the non-functional rules.
- [PHASES.md](PHASES.md) — the eight phases, each with its demonstrable acceptance.
- [docs/acceptance-f1d.md](docs/acceptance-f1d.md) — the F1 acceptance preparation runbook: prerequisites, the
  command, the seven gates and what each proves, the reserved legs.
- [AGENTS.md](AGENTS.md) — how a change is made here, by a person or a harness.
- [docs/standards/](docs/standards/STANDARDS.md) — the binding standards: the rules, the failure classes, the
  testing, CI and release rules, and the lessons.
- [docs/adr/](docs/adr/) — the decisions behind the architecture.
- [docs/templates/](docs/templates/brief.md) — the brief and the retrospective.

## How to run it

Bun and TypeScript only; there is no build step, because the packages export `src/index.ts` directly.

```sh
bun install
bun run check      # typecheck, lint and the tests: what CI runs
bun test test/ci   # the negative proofs of the CI checks
```

The two services:

```sh
bun run patrol --help                  # the CLI: the usage and the commands below
bun run patrol --version
bun run patrol config check --file patrol.yaml   # validate a configuration
bun run patrol doctor                  # typed status: config, the runtime mode, the trust record and the version
bun run patrol board                   # the cards, read from the API: needs PATROL_API_PORT
bun run patrol show <card>             # one card, read from the API: needs PATROL_API_PORT
```

`board` and `show` are the CLI over the API: they read the token from `$HOME/.config/patrol/api-token` and need the
daemon's port in `PATROL_API_PORT`, and they fail with a typed line (`api port not configured`, `api token missing`,
`api unauthorized`) instead of guessing.

When a blocked card has a stored reason, `/board` and `/cards/<id>` include it as `blockedReason` and the CLI
prints it alongside the card. The API masks the bearer token, values from `$HOME/.config/patrol/secrets.env` and
recognized credential formats before limiting the reason to 512 UTF-16 code units. If the secrets file cannot be
read or parsed, a response containing reasons fails with HTTP 500. The CLI escapes terminal control characters.

`bun run patrol serve` starts the API daemon on loopback. One variable is required and one is optional, and it
refuses, rather than guessing, when either is invalid:

- `PATROL_API_TOKEN_FILE` — required. It names the token file: exactly one 64-hexadecimal token. Do not create
  the file by hand — `serve` creates it on first start with `O_EXCL` and mode `0600` (never a world-readable
  window, never an overwrite) and reuses it after; a malformed existing file is refused, never replaced.
- `PATROL_API_PORT` — optional, `0` by default, which binds a free port. The port in use is printed on start.

```sh
export PATROL_API_TOKEN_FILE="$HOME/.config/patrol/api-token"   # serve creates it on first start; the CLI reads the same file
export PATROL_API_PORT=7717
bun run patrol serve                          # prints the loopback port it bound
curl -s http://127.0.0.1:7717/health          # 200, no token needed
curl -s -H "Authorization: Bearer $(cat "$PATROL_API_TOKEN_FILE")" \
  http://127.0.0.1:7717/doctor                # the typed doctor, over the API
```

`/health` is the only route that answers without the token. `/doctor`, `/board`, `/cards/<id>` and `/events` need it,
answer `401` without it, and `405` to anything but `GET`; `/board`, `/cards/<id>` and `/events` answer `503 board
unavailable` until the board reader is wired in F1b, and `/doctor` answers with the same checks the command prints. An
unknown path is a `404`. Each refusal is a typed status, not a silent fallback.

`doctor` is tri-state and only `yes` passes: the configuration, the runtime mode the composition root declares
(`local-trusted` in F1, and `no` while no runtime is wired), the trust record for the checkout the command runs in,
and the version. An opt-in counts only when its record names this checkout's canonical path **and** its root commit;
a record for another repository is `no`, and a trust file that exists but cannot be read is `unknown`, never an empty
list. The trust line names no path; the configuration line names the file it read, as its errors do.

The daemon binds `127.0.0.1` only, refuses a request whose `Host` is not the exact loopback authority, refuses a
non-GET without a matching `Origin`, and compares the bearer token in constant time. It stops on `SIGTERM` or
`SIGINT`, leaving the port unbound.

`bun run evidence` writes `evidence.json` for the CI check job: the commit, the job, the platform, the outcome, the
timings and the test counts, from the job's environment, never the captured stdout or the environment dump. CI runs
it and uploads the file as an artifact.

## The flow in one paragraph

A card is an issue or a request. It becomes a brief that names the base SHA, the scope and the acceptance criteria,
and an approach that can bar the change before any code exists. The plan is then built as N candidates in parallel,
each in its own worktree or sandbox, and reviewed blind by a harness that did not produce it, against a rubric. The
kernel decides deterministically, and a decision it cannot make becomes a blocked card that names the reason: there
is no silent fallback. The winner leaves as a single pull request whose body names the head SHA, CI runs on that
exact commit, and a human merges it. Every transition records the SHA, the run, the persona digest and the rubric
digest, so the evidence chain runs from the reviewed head to the commit on `main` to the tag. Parallelism applies
only to independent tasks: every shared resource has a lease, and one integrator arbitrates overlaps. A kill in the
middle of a round resumes by its `dispatch_key`, and every RETURN becomes a lesson.

## Phase status

| phase | state |
| --- | --- |
| F0 — docs and guardrails | done: the standards, the ADRs, the templates, the docs CI, the toolchain, the CLI skeleton, the configuration, the redacting logger, the doctor and `evidence.json` |
| F1 — vertical slice | done (v0.1.0-beta.1): in `main` are the kernel (states, rounds, gates, schemas), the reconcile loop with bounded repair, the `local-worktree` runtime with recovery by proven identity, the API on loopback with its token, Host gate and read routes, the CLI over the API, the SQLite store, the board read port, the fake world, the developer persona with the local forge helper, the Claude harness adapter, the `local-trusted` opt-in with the run entrypoint, and the acceptance preparation harness with its runbook |
| F2 — personas and the contract | in progress: in `main` are the F2 acceptance stub (`scripts/acceptance-f2.ts`, one named step per matrix line, green only on observable result plus negative proof), the richer `plugin.json` loader with zero-effect refusal (A1a, green), the initial persona bundles with canonical digests (A1b, green), the review rubric with its canonical digest (R, green), the extension contract with negotiation (A4a, green), the local OCI reference cycle on the fake engine (A4b, green), the problems contract with class, cause and not_delivered on repeat (A2, green), the improvement queue stub (A3, green), the A/B scorer, runner and decision set (A5, landed, the line stays red until the operator's real Haiku report), the hermetic-spawn and private-read guards, the api-token carry-over fix (#65 merged; C1, the check green), and the carry-over repair budget reaching the loop through `patrol run` (#74; C2, green); next are the F1-debt filler (A6) and the remaining carry-over line (C3) |
| F3 — parallel candidates and selection | not started |
| F4 — the real forge | not started |
| F5 — the front end | not started |
| F6 — omni and OpenShell | not started |
| F7 — trace and context | not started |
| F8 — operation and 0.1.0 | not started |

A phase ends with an annotated tag on a verified commit on `main`; the tag and the release are the maintainer's.

## License

MIT. See [LICENSE](LICENSE).
