# F1d final acceptance — harness and procedure

Status: **preparation**. This document and `scripts/acceptance-f1d.ts` prepare the F1 final acceptance for
the `developer` persona run. The acceptance itself runs later, after F1b2 (the real BoardReader) and the
Claude adapter land; until then the harness proves every mechanic against a deterministic stub turn through
the real `local-worktree` runtime. Nothing here claims a real agent turn happened.

## Run

Prerequisites: `bun` and `git` on the declared unit path; a throwaway target repository (the harness
publishes `acceptance/<card>` refs into it and commits stub turns on top of its HEAD — never point it at a
repository whose history must stay untouched). No opt-in needs to exist beforehand for the preparation: the
script records one into its own temp home (below). The real run additionally requires the adapter from F1b2
and an operator-recorded opt-in (see "What the real run changes").

```sh
bun run acceptance --repo DIR [--out PATH] [--card ID] [--keep]
# equivalent: bun scripts/acceptance-f1d.ts --repo DIR [--out PATH] [--card ID] [--keep]
```

| option     | meaning                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `--repo`   | required. The target checkout (a subdirectory resolves to its top level). Refused when it is not a single-root git checkout.         |
| `--out`    | where `evidence.json` is written (default: `./evidence.json` in the working directory). Written `0600`.                              |
| `--card`   | card id recorded in the evidence and the forge branch name (default: `f1d-acceptance`).                                              |
| `--keep`   | keep the temp root (operator home, forge, worktrees, pid files) after the run so the operator can inspect it; otherwise removed.     |

- All homes, worktrees and the forge live in one fresh temp directory. Each run gets its own worktree
  subdirectory under the work root, so reusing a work root with leftovers from an earlier run cannot fail
  this run's `no-orphans` verdict; the subdirectory is removed at the end of the run.
- The operator home is a temp directory the script creates — never the real `~/.config/patrol`. In this
  preparation the **script** (acting as the operator for its own temp home) records the opt-in there before
  the run; the harness itself only reads the record and never writes it. The real acceptance run requires an
  operator-recorded opt-in and writes none.
- Output goes through the redacting logger: gate lines on stdout, each failed gate's redacted reason on
  stderr. Exit code: `0` all gates pass, `1` any gate fails (or output is withheld), `2` bad arguments.
- Attach to the phase record: the `evidence.json` at `--out` (curated: SHAs, digests, gate verdicts,
  durations — no machine paths, no logs), the gate lines, and the CI run of the head that was run.

## Gates, in order

| gate             | proves                                                                                                                                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `persona-digest` | `content/personas/developer` verifies: sorted paths, LF endings, digest field excluded.                                                                                                                                                                                       |
| `trust-record`   | An operator opt-in record for the canonical repo + root commit already exists (read read-only; the harness never writes it) and lets the runtime create (and destroy) a sandbox. Absent or invalid records fail typed with a reason.                                          |
| `turn-complete`  | One turn completes on the real runtime: result read from `.patrol/result.json`, head is a commit SHA.                                                                                                                                                                         |
| `forge-publish`  | The completed head publishes to the bare forge exactly once: create-only publish, idempotent republish, ref read back equal.                                                                                                                                                  |
| `group-stop`     | A long turn with a grandchild is stopped as one process group (leader and grandchild dead, group not alive) and its sandbox destroyed. This proves neither a kill nor a dispatch-key resume; the `kill-resume` name stays reserved for the real F1b2/F1d leg.                 |
| `no-orphans`     | Killed pids stay dead and no sandbox directory survives under the work root.                                                                                                                                                                                                  |
| `evidence-valid` | The run evidence builds, validates against the closed schema v1, and is written (0600).                                                                                                                                                                                       |

## Group-stop procedure (preparation)

1. Create the sandbox and start the long turn (`startTurn` with a generous deadline). The stub announces
   `{pid, child}` in `.patrol/pids.json` inside the worktree; the harness validates the shape (two positive
   integers, distinct) before trusting it.
2. Wait for that announcement. Never stop on a timer guess and never by name pattern: the identity is the
   announced pid pair inside the runtime's own process group.
3. `stopTurn` is the only stop. It signals the group (TERM, then KILL inside the stop budget), reaps the
   leader, and proves the group gone before returning; a probe error refuses typed (`group`) and signals
   nothing further.
4. Verify independently of the exit reporting: `turnState.group_alive === false`, each announced pid fails
   `kill(pid, 0)` with ESRCH, and after `destroy` both the worktree and its temp home are absent. The sandbox
   is destroyed in a `finally` on every path, so a leg that fails midway leaks neither the process nor the
   worktree.
5. There is deliberately **no rerun leg**: a second publish for one dispatch is a second effect (A13), and a
   fresh run is not a resume. The real `kill-resume` leg — daemon killed mid-turn, recovered by its persisted
   identity, adopted by `dispatch_key`, one forge effect — belongs to F1b2b and the final F1d run.

## Evidence

`evidence.json` is the schema-v1 `run` kind (`mode: local-trusted`, `runtime: local-worktree`): card id,
base and head commit SHAs, the gate verdicts above, harness name/version, persona name/digest, and the
wall-clock span. It is curated by construction: no machine paths, no temp-home locations, no token material,
no raw logs — SHAs, digests, names and durations only. An invalid object is refused before writing, and no
evidence is written at all until the persona, the base and the head are proven: the schema has no "absent"
for those fields, so a failed preparation reports the reason instead of inventing a zero digest.

## What the real run changes (after F1b2)

- The harness identity becomes the real Claude adapter: name `claude`, its reported version, and its argv in
  place of the stub. The gates and the evidence shape do not change.
- Authentication enters exactly as proven by M6: the token from the 0600 file is present **only** in that one
  child's environment (`CLAUDE_CODE_OAUTH_TOKEN`); the temp HOME receives no operator files, and the
  operator login is rechecked intact afterwards (the harness records a gate for it at that point).
- The opt-in is recorded by the operator before the run; the real run never writes it (the preparation
  script's temp-home record is the only exception, and it stays inside the temp home).
- The task envelope's issue snapshot digest stops being the all-zeros stub and binds the real issue snapshot.
- The daemon leg adds the reserved `kill-resume` gate: kill the daemon mid-real-turn, resume by
  `dispatch_key`, one effect on the forge, teardown leaves no child process and no bound API port.
- The board the run reads comes from the real BoardReader wired by F1b2, replacing the 503 seam.
