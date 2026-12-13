# ADR 0004: Runtimes and isolation

- **Status:** accepted, 2026-12-13 (decisions D4, D12 and D15 of the architecture vote, with their conditions)
- **Deciders:** the maintainer; voted by claude, codex, agy and ds

## Context

Real use runs agents in OpenShell, through the omni extension. Patrol must also be a minimal working stack without
OpenShell, for local use and tests. The simplest option and the safest option differ, so the threat is named here
instead of being found later.

## Decision

1. **One runtime port, the omni turn port:** create the sandbox, put and read files, detached exec, live read, cancel
   and destroy. The port suite runs against every implementation.
2. **Three implementations:**

   | runtime | use | isolation |
   | --- | --- | --- |
   | `process` | CI, with the deterministic fake harness only | none; **refuses a real harness by construction** |
   | `local-worktree` | the minimal local stack and local tests | `mode=local-trusted`, with the controls below |
   | `openshell` (omni, F6) | real use | VM, Landlock, network policy, credential markers |

3. **The controls of `local-worktree`:**
   - **The workspace:** a disposable `git worktree` at the base SHA, never the operator's checkout.
   - **The process:** its own process group, with a timeout, kill-group and teardown proven (no orphan, worktree
     removed).
   - **The environment:** a minimal allowlist, and a temporary `HOME` that holds only that harness's own auth.
   - **The sandbox:** the harness's strictest native sandbox, for example a workspace-write sandbox with the network
     off where the harness offers one.
   - **Credentials:** no forge token. Patrol publishes, never the agent.
   - **Explicit opt-in:** the operator opts in to `local-trusted` for a trusted checkout, and the opt-in is
     recorded. Without it, `local-worktree` refuses to run; a default never selects it.
   - **Never silent:** `mode=local-trusted` is recorded in the envelope and the evidence of every run, and `doctor`
     shows it.
   - **Inputs:** a repository whose inputs come from third parties (issues, pull request comments, external
     dependencies) is refused unless the runtime is OpenShell.
4. **No sandbox receives** a networked MCP or a forge credential. Context and memory arrive as files before the turn.
5. **A `container` runtime** (docker or apple) stays possible behind the same port. It is not built now and not ruled
   out.
6. **Engines in CI** (D12):
   - F1 runs without Docker.
   - The Docker engine job starts with the engine code (F2), path-filtered on engine, install and release changes.
   - The Apple suite starts at F2, isolated and authorized.
7. **Runners** (D15):
   - Pull requests run on hosted runners only.
   - The Apple rehearsal never runs on a pull request from a fork. It runs only on a SHA the maintainer authorized, as
     a dedicated user, with a per-job namespace, the engine self-test in the first 30 seconds and no prune.

## The threat this accepts: same-uid read of operator secrets

A harness in `local-worktree` runs under the operator's own uid. It can read everything that uid can read:

- Patrol's own secret files (`0600` protects against other users, not against the same user);
- SSH keys;
- forge credentials on disk;
- the operator's other repositories.

A disposable worktree, an environment allowlist and a temporary `HOME` reduce the accidental paths. They do not stop
an agent that is told, for example by a prompt injected through repository content, to read an absolute path.

**The residual risk is accepted only** for local use and tests on repositories whose inputs the operator controls.
Four controls bound it:

- the operator's explicit opt-in for a trusted checkout;
- the declared mode, never silent;
- the refusal of third-party inputs outside OpenShell;
- the harness's native sandbox.

Real use is OpenShell, where the agent runs in a VM with no operator credential.

This threat replaces nothing the predecessors had. omni ran agents only in OpenShell. It is written here because a
review decision that introduces a weaker mechanism lists the threats it leaves open (STANDARDS checklist 14).

## Consequences

- **F1 has a real local run** without Docker or OpenShell, and the cost is declared.
- **F6 proves the same card on both runtimes,** with network denial and credential markers.
- **A finding that the local mode can read operator secrets is not new.** It is this ADR. A finding that the mode is
  silent, or accepts third-party inputs, is blocking (A21).

## Alternatives rejected

- **`container` as the local default (B of D4).** It rebuilds part of OpenShell inside Patrol and puts the Apple
  container network on the critical path of the minimal stack.
- **Self-hosted runners for pull requests (B of D15).** That is code execution on the operator's machine from any
  public pull request.
