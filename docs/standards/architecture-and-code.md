# Architecture and code

Rules for the shape of Patrol's code. Each rule has three parts:

- **Rule:** what to do.
- **Why:** the defect that taught it, in v0 (the archived predecessor) or in an earlier implementation.
- **Check:** how a reviewer or a test confirms it.

Testing, CI and releases are covered in [testing-ci-release.md](testing-ci-release.md).

## Boundaries

### A1. Layers, one direction; extensions only through the contract

**Rule.** The code lives in the layers of [ARCHITECTURE.md](../../ARCHITECTURE.md#layers):

- `kernel` is pure and imports nothing;
- `orchestrator` imports `kernel`, `platform` and `contract`;
- `apps/patrol` and `apps/shell` sit on top, and the shell talks only to the API.

Extension code never lands here. omni, tracepatrol and contextpatrol talk to Patrol only through the versioned
contract (`kind`, never an extension id), and Patrol talks to them only through their native APIs behind a kind
adapter.

**Why.** In earlier implementations every module pinned an exact commit of the base, so each fix to the base re-cut
four repositories and repeated every proof. A core that is also a "module" of itself added ceremony and no boundary.

**Check.**

- A CI guard fails any import against the direction.
- No path or import names an extension.
- Extensions depend on a contract version, never on a commit of this repository.

### A2. Every process seam is a port with a fake

**Rule.** Anything that crosses a process boundary goes through an injected port: running a command, the
environment, the clock, files, the container engine, signals, network and output. A port arrives in the pull request
that first uses it, together with its fake and a contract suite that runs against both the fake and the real thing.

```ts
export interface Clock {
  now(): number;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

export interface ContainerRuntime {
  run(spec: RunSpec): Promise<void>;
  inspect(name: string): Promise<ContainerInfo | null>;
  stop(name: string, timeoutSeconds: number): Promise<void>;
  remove(name: string): Promise<void>;
}
```

**Why.** Every defect that cost a release cycle sat at a seam, where only the logic had unit tests:

- a supervisor racing its own teardown;
- a child without `PATH`;
- output truncated before it was redacted;
- a fixture creating what the code had to create.

**Check.** The pull request adds the port, the fake and `test/<port>-contract.ts`. That suite is imported by a
fake-backed test and by a real-backed test. The contract covers every operation the port declares, and every class
that implements the port is constructed by the composition root (or the factory the composition root uses); a guard
test proves the construction.

### A3. Read the world at composition roots, through real adapters

**Rule.** The process is read in two kinds of places only:

- **Composition roots:** the entry points that wire a program together, such as the CLI and the daemon
  entries. They read `process.env`, `HOME`, `process.cwd()` and `process.argv`.
- **Real adapters behind a port,** such as the system clock and the docker runtime. They touch the real thing.

Everything else receives values and ports as arguments. No path tied to a machine or a user is written into the
code. The one fixed `PATH` list of A4 is a declared constant, not a machine path.

```ts
// apps/patrol: a composition root
const home = process.env.HOME ?? "";
await run(argv, { home, cwd: process.cwd(), clock: systemClock, sink: new ConsoleSink() });
```

**Why.** A first draft of 0.0.2 hardcoded the maintainer's home directory. Earlier, an e2e harness passed an empty
`HOME` to the redaction while the code under test had the real one, so the test proved the wrong path.

**Check.**

- A guard test fails if `process.env`, `os.homedir`, `Date.now` or `process.cwd` appears in `packages/` or `apps/`
  outside the files it lists as composition roots and real adapters. Adding a file to that list is a reviewed change.
- The machine-path scan in CI finds no user home path in the repository.

### A4. A child process gets an explicit environment

**Rule.** A child process never inherits the parent's environment. It gets an explicit map built from one declared
`PATH` list and the variables the unit names.

**Why.** An archived service supervisor started tools without `/opt/homebrew/bin`, which only a real macOS install
revealed. Another service crashed in a loop because it read credentials the deploy never gave it.

**Check.** A test spawns a child with a minimal parent `PATH` and asserts that the child's environment is exactly
the declared one. A guard test forbids spreading the parent environment (`...process.env`) anywhere in the code.

## Data and decisions

### A5. Decide on typed states, never on text

**Rule.** An outcome is a discriminated union, and health is a typed status (`ok | warn | fail | waiting`). Code
decides on the state; text is only its rendering. Never decide by parsing another process's human-readable output.

```ts
type Read = { kind: "absent" } | { kind: "values"; values: readonly string[] } | { kind: "failure" };
```

**Why.**

- The archived doctor matched line prefixes, and an excuse rule filtered text where the difference was a state.
- An error summary took the last five lines and hid the one `FAIL` above them.

**Check.**

- No `startsWith("FAIL")`-style matching outside a renderer's own tests.
- Exit codes come from states (`doctorExit(checks)`), never from rendered text.

### A6. "Absent" must be proven; anything else is broken

**Rule.** `ENOENT` means "absent" only after the nearest existing ancestor is shown to be a real directory that
resolves. A dangling link, a non-directory, `EACCES`, `ELOOP` or `ENOTDIR` anywhere on the path is a failure.

**Why.** In 0.0.2 a dangling `~/.config/patrol` link made `secrets.env` read as absent. The logger opened without
the known secrets, and a secret reached output raw.

**Check.** Every absent-or-valid branch has regressions for:

- a dangling parent;
- a dangling grandparent;
- a parent that is a regular file;
- a real-directory control.

### A7. Fail closed at trust boundaries

**Rule.** Two cases, and only the first one silences output:

- **Redaction lacks what it needs:** the home is empty, or the secrets cannot be read. The program writes one fixed
  line to stderr, writes nothing to the sink and exits non-zero.
- **Invalid input with a healthy logger,** such as an invalid configuration. The program reports a structured
  diagnosis through the logger (path and message, never the value), exits non-zero and changes no state.

Neither case may degrade to raw output or partial work.

**Why.** Archived redaction returned the text unchanged when its home was `""`. That one default disabled it in CI.

**Check.**

- For the first case, a test asserts the fixed line, the exit code, an empty sink and an unchanged filesystem.
- For the second case, a test asserts the diagnosis paths, the exit code, the absence of the value and an unchanged
  filesystem.

### A8. Errors are values; causes are never replaced

**Rule.** Above the adapters, expected failures (invalid input, missing file, refused operation) are returned values
that name the path or key.

- A real adapter may surface I/O failures as exceptions, as the platform does.
- The port boundary, the code that calls the adapter, normalizes them into values and keeps the original cause,
  with its code and message, for diagnosis.
- `throw` above the port boundary is for programmer errors.
- A cleanup failure is reported and never replaces the error that caused the cleanup.
- An abort is not a failure. A cancelled operation undoes only what this run created and rethrows the abort; it
  never stops, removes or recreates what it found in place.
- Human output is the typed cause through the redacting logger; a fixed line without the cause is a replaced cause.

**Why.** An archived teardown logged its own failure and exited `0` on a stop it had not proven. Elsewhere a
partial start lost its original error behind the cleanup's. In PR #4 an abort during readiness was handled as
"not ready", and the install removed the user's running database.

**Check.**

- Tests assert that the original cause survives a failing cleanup, and that a failed teardown exits non-zero.
- Tests abort during each wait and assert that resources found in place are untouched.
- Boundary tests feed an adapter exception and assert a value carrying the original cause.

## Output and secrets

### A9. One output boundary, redacted whole, before truncation

**Rule.** Two kinds of output, each with one path:

- **Human output** (stdout, stderr, logs) goes through the logger. The logger redacts the whole text before it
  cuts anything:
  - known values in raw, JSON-escaped, URL-encoded and base64 forms;
  - PEM blocks, URL credentials and bearer tokens.

  Only fixed literal strings may bypass it: usage, and the withheld line.
- **Machine output** (`evidence.json` and any other artifact with a schema) is built from typed fields that its
  schema names. It never carries captured stdout, stderr or environment.

**Why.** Archived CI output kept only a tail of each step and was redacted after the cut, so a secret could be split
and its pieces escape.

**Check.**

- A guard test forbids `process.std*.write`, `Bun.std*`, `Bun.write(Bun.std*)` and `console.*` outside
  the one stdio module.
- The test procedure for the cut is T5.
- Machine output is validated against its schema (T7).

### A10. Secrets never ride in arguments, logs, errors or fixtures

**Rule.**

- Secrets pass through `0600` files or through the environment of the one process that needs them.
- Error messages name the key or path, never the value.
- Tests use a synthetic secret: a value made for the test that nothing real accepts.
- A fixture taken from a real system keeps only the fields its parser reads, from resources made for the capture.
  Redaction is not a method: an environment array, a URL with credentials, a hostname or another project's
  resource survives it.

**Why.** An operator can paste a token into any field. Any message that echoes a value publishes it.

**Check.** Tests feed a synthetic secret into every input the change reads and assert that it never appears in
stdout, stderr, files written or thrown messages (T5). A captured fixture has a test that fails on any key
outside its allowlist, and a secret scan runs in CI on every pull request before the tests.

## Processes and resources

### A11. Act only on what you can prove is yours

**Rule.** Stop, remove or signal only resources you can prove belong to this installation, and prove it again right
before acting:

- **Containers, volumes and networks:** name **and** ownership label, read from the engine at that moment.
- **Processes, two cases:**
  - *A live handle.* The supervisor that spawned the process group, and still holds the child and observes its
    exit, uses that handle as the identity. It signals the group while the group is alive and stops once the group
    is gone.
  - *A persisted ID.* A PID or process group read back from a file, or from another run, is not proof, because the
    system reuses PIDs. Before signalling, confirm identity against what was recorded at spawn, for example the
    start time and the command, from the process table.

A homonym without the label, or a persisted ID that fails the identity check, is never touched.

**Why.** Archived cleanup and its fakes matched containers by name. A label check was missing until a test fake
was taught to answer with the labels a container was created with.

**Check.**

- A test creates a same-named resource without the label, and a neighbour process with the same name, and asserts
  both survive.
- Once a persisted ID exists, a test whose recorded PID now belongs to another process asserts that no signal is
  sent.

### A12. One teardown, synchronous signals, a stop budget

**Rule.**

- Signal handlers use `process.on`, never `once`. They only mark `stopping` and abort watchers, synchronously.
- There is one teardown promise, which every exit path awaits.
- Before each spawn or run, check `stopping` again.
- The stop budget is explicit and below the platform's grace: launchd `ExitTimeOut`, systemd `TimeoutStopSec`, the
  caller's own limit.
- Container stops pass an explicit timeout.

```ts
let stopping = false;
const control = new AbortController();
const ask = () => { if (!stopping) { stopping = true; control.abort(); } };
process.on("SIGTERM", ask);
process.on("SIGINT", ask);
```

**Why.** An archived supervisor's watcher saw its own teardown stop a container, read that as a crash, and exited
mid-teardown. That left a container holding a port. Review then found four more ways to the same orphan:

- `once` handlers;
- a 180 s readiness wait that could not be interrupted;
- a listener added on every poll;
- a run started after the stop request.

**Check.** The order and deadline cases follow T2: a second signal, a stop during start, a stop within the stop
budget, and a child that ignores `TERM`. The real-process proof follows T4: no descendant alive, and the port binds.

### A13. Idempotent, and no effect on failure

**Rule.**

- Installing twice converges to the same state and the same record.
- Restart and remove never create: they act only on what the record and the engine prove installed.
- A failure part-way undoes what this run created.
- A `check` command makes no persistent change: no file, directory, record, container or setting. It may still
  write to stdout and stderr as A7 and A9 allow.

**Why.** Archived installs resumed by convergence but had no zero-effect proof. A second install that changed the
record was caught only by an e2e step.

**Check.** Tests snapshot the home tree and the engine inventory before and after a failing run and a repeated run.
The rollback reconciles what exists in the engine (ownership labels, absent before this attempt), never a flag set
after a call returns: a create the engine committed but the call reported as aborted or timed out must not escape.

## Code hygiene

### A14. Deterministic output

**Rule.** Sorting and formatting do not depend on locale, time zone or map order. Use plain comparisons; time comes
from the injected clock.

**Why.** 0.0.2 sorted errors with `localeCompare`, so the order could differ between machines.

**Check.** No `localeCompare` and no `toLocale*` in the code.

### A15. A new dependency needs a reason

**Rule.** Add a dependency only when Bun cannot do the job correctly. The pull request says what it adds, pins an
exact version and updates the lockfile.

**Why.** 0.0.2 needed `yaml`, because Bun's built-in parser silently accepts duplicate keys. That is a reason; "it
is popular" is not.

**Check.** `package.json` has no ranges (`^`, `~`). The pull request description justifies each new entry.

### A16. Names say what; comments say why; nothing narrates history

**Rule.**

- Code, comments and docs are in English.
- A comment explains a constraint, not the next line.
- No code, comment or flag keeps compatibility with v0 or omni. Their behaviour comes over through an inheritance
  map row (A20), as this project's own code.
- Paths between released versions of this Patrol are allowed: an upgrade from one tag to the next, or a migration of
  Patrol's own store schema. Each is documented and tested as a supported path.

**Why.** Comments such as "older bridges wrote only a timestamp" kept a past format alive in readers' minds and in
code paths.

**Check.**

- A guard rejects `legacy`, `archived`, `backward compat` and `older (bridge|format|record)s?` in the code.
- `migrat` and `previous version` are allowed only in the files of a documented upgrade or schema-migration path.
  The guard lists those files, and adding one is a reviewed change.

### A17. Pure core, thin shell

**Rule.** A function either decides or does I/O. A decision that depends on I/O receives the I/O result as data.
No function both plans steps and runs them.

**Why.** The archived e2e driver was a thousand-line `main()`. Its error path could not be tested, so a redaction
gap at the throw site went unproven.

**Check.** Each decision has a test that calls it directly with data, without spawning anything.

### A18. A doc claim is backed or removed

**Rule.** A sentence in the docs that states behaviour is backed by a test or by release evidence. A claim nothing
backs is deleted, not softened.

**Why.** Archived docs said a doctor line "may read waiting". The base doctor never printed that word.

**Check.** The reviewer asks of every behavioural sentence in the diff which test or evidence backs it.

## The store, inheritance, runtimes and content

### A19. One writer; security decisions are one atomic statement

**Rule.**

- The core store is SQLite in WAL mode behind a store port, and the daemon is its only writer. The CLI and the shell
  write through the API.
- A counter, lock or flag that gates authentication or authorization changes in one statement (`BEGIN IMMEDIATE`
  with `UPDATE … RETURNING`), and the decision is taken on what that statement returns.
- `busy_timeout`, `synchronous`, and the file and directory modes are declared in one place.
- Every schema change ships a forward migration.

**Why.** In v0 PR #24 the login throttle read the failure count, added one in code and wrote it back. Twenty
parallel wrong logins left the count at 1, and the twentieth, with the right password, signed in.

**Check.**

- A real concurrency test against SQLite for each security-atomic path (throttle, session revocation, approval
  invalidation): 20 parallel requests, one count.
- A restore test from a `VACUUM INTO` backup.
- A migration test on a database from the previous phase.

### A20. Nothing comes over without its map row

**Rule.** Code, tests and fixtures brought from v0 or omni have a row in the
[inheritance map](../adr/0001-restart-and-inheritance-map.md): `path:line` at a pinned commit, a decision (port,
rewrite or do not bring), the destination package and the phase. A mechanism that replaces an original closes every
threat the original closed, or the row says which it leaves open.

**Why.** The v0 rewrite lost solutions its predecessor had (a data directory layout, an engine's real output shape,
an exact `Origin` check), and met each again as a defect.

**Check.** The inheritance-map gate in CI fails when a package exists without a row naming it as a destination, or
when a row is malformed. The reviewer checks each ported mechanism against its source (checklist 14).

### A21. A runtime declares its isolation, and the declaration is enforced

**Rule.**

- `process` refuses a real harness by construction, not by a flag.
- `local-worktree` runs as `mode=local-trusted`:
  - the mode is recorded in the envelope and the evidence of every run, and `doctor` shows it;
  - each harness runs in its strictest native sandbox, with a temporary `HOME` holding only that harness's auth, a
    minimal environment allowlist, no forge token and its own process group with a timeout;
  - a repository whose inputs come from third parties (issues, pull request comments, external dependencies) is
    refused unless the runtime is OpenShell.
- A sandbox never receives a networked MCP or a forge credential.

**Why.** A harness under the operator's uid reads what that uid reads, the operator's own `0600` files included
([ADR 0004](../adr/0004-runtimes-and-isolation.md)). The risk is acceptable only when it is declared and bounded.

**Check.**

- A test runs a real-harness envelope on `process` and asserts the refusal.
- A test asserts the mode in the envelope, the evidence and the doctor output.
- A test feeds a third-party-input repository to `local-worktree` and asserts the refusal.

### A22. Persona content is data and grants nothing

**Rule.**

- Personas, skills and rubrics are content, with a version and a digest over normalized bytes (sorted paths, LF,
  digest field excluded). The loader takes a bundle path.
- A persona never rewrites itself at runtime. Adaptation is pinned data per attempt.
- No persona, overlay or feedback grants a permission. Tools and permissions come from the runtime and harness
  policy.

**Why.** Reproducible selection needs the same bytes behind the same digest, and content that can grant permissions
is an injection path.

**Check.**

- The same content in a different file order or line ending has the same digest.
- An invalid bundle is refused with zero effect.
- A persona that declares a permission outside the policy is refused.

### A23. One toolchain: Bun and TypeScript

**Rule.** Code in this repository is TypeScript run by Bun: the product, its tests and the CI checks. No Python,
shell script or other language holds logic. A workflow step may call a pinned external tool (gitleaks, the Markdown
linter) and a few lines of shell to invoke it. A CI check uses only `node:*` modules, works offline, and has a
`bun test` case for its exit code and its diagnostic. The CI checks live in `scripts/ci/check-*.ts` and their proofs
in `test/ci/`; they print through `console`, because the output-boundary guard (A9) covers the product packages.

**Why.** The first F0 checks were written in Python, a second toolchain the stack does not use: another runtime to
pin, and code no reviewer of the product reads with the same rules. The maintainer decided on 2026-12-13 to keep one.

**Check.** No `.py` file, and no interpreter other than Bun in the workflows outside the steps that call a pinned
external tool.
