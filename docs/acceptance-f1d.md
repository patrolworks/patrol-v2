# F1d final acceptance — harness and procedure

Status: **preparation**. This document and `scripts/acceptance-f1d.ts` prepare the F1 final acceptance for
the `developer` persona run. The acceptance itself runs later, after F1b2 (the real BoardReader) and the
Claude adapter land; until then the harness proves every mechanic against a deterministic stub turn through
the real `local-worktree` runtime. Nothing here claims a real agent turn happened.

## Run

```sh
bun scripts/acceptance-f1d.ts [--repo DIR] [--out PATH] [--card ID] [--keep]
```

- `--repo` is the target git repository (default: the current directory). The harness writes **nothing** into
  it except git objects reachable from the stub commits and the `acceptance/<card>` refs it creates there for
  publishing; all homes, worktrees and the forge live in one fresh temp directory, removed at the end unless
  `--keep` is passed.
- The operator home the harness uses is a temp directory it creates — never the real `~/.config/patrol`. The
  trust record is written there by the harness (`recordOptIn`) for the temp-home run only.
- Exit code: `0` all gates pass, `1` any gate fails (the evidence still records the failure), `2` bad arguments.

## Gates, in order

| gate             | proves                                                                                                                                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `persona-digest` | `content/personas/developer` verifies: sorted paths, LF endings, digest field excluded.                                                                                                                                                                                       |
| `trust-opt-in`   | The trust record for the canonical repo + root commit lets the runtime create (and destroy) a sandbox. Without it the runtime refuses typed, before any worktree (F1b1 proofs).                                                                                               |
| `turn-complete`  | One turn completes on the real runtime: result read from `.patrol/result.json`, head is a commit SHA.                                                                                                                                                                         |
| `forge-publish`  | The completed head publishes to the bare forge exactly once: create-only publish, idempotent republish, ref read back equal.                                                                                                                                                  |
| `kill-resume`    | A long turn with a grandchild is stopped as one process group (leader and grandchild dead, group not alive), its sandbox destroyed, the forge ref untouched by the killed leg, then a fresh run under the same dispatch identity completes and advances the ref exactly once. |
| `no-orphans`     | Killed pids stay dead and no sandbox directory survives under the work root.                                                                                                                                                                                                  |
| `evidence-valid` | The run evidence builds, validates against the closed schema v1, and is written (0600).                                                                                                                                                                                       |

## Kill/resume procedure

1. Create the sandbox and start the long turn (`startTurn` with a generous deadline). The stub announces
   `{pid, child}` in `.patrol/pids.json` inside the worktree.
2. Wait for that announcement. Never kill on a timer guess and never by name pattern: the identity is the
   announced pid pair inside the runtime's own process group.
3. `stopTurn` is the only stop. It signals the group (TERM, then KILL inside the stop budget), reaps the
   leader, and proves the group gone before returning; a probe error refuses typed (`group`) and signals
   nothing further.
4. Verify independently of the exit reporting: `turnState.group_alive === false`, each announced pid fails
   `kill(pid, 0)` with ESRCH, and after `destroy` both the worktree and its temp home are absent.
5. Resume means a **fresh run under the same dispatch identity** (`cardId` + round): the killed leg produced
   no publish, the resumed leg completes, and the forge publish with the pre-kill head as the lease
   expectation advances the ref exactly once. True cross-process reattach by `dispatch_key` is the F1b2
   loop's scope; this procedure is the teardown-and-rerun half it re-cites.

## Evidence

`evidence.json` is the schema-v1 `run` kind (`mode: local-trusted`, `runtime: local-worktree`): card id,
base and head commit SHAs, the gate verdicts above, harness name/version, persona name/digest, and the
wall-clock span. It is curated by construction: no machine paths, no temp-home locations, no token material,
no raw logs — SHAs, digests, names and durations only. An invalid object is refused before writing.

## What the real run changes (after F1b2)

- The harness identity becomes the real Claude adapter: name `claude`, its reported version, and its argv in
  place of the stub. The gates and the evidence shape do not change.
- Authentication enters exactly as proven by M6: the token from the 0600 file is present **only** in that one
  child's environment (`CLAUDE_CODE_OAUTH_TOKEN`); the temp HOME receives no operator files, and the
  operator login is rechecked intact afterwards (the harness records a gate for it at that point).
- The daemon leg adds: kill the daemon mid-real-turn, resume by `dispatch_key`, one effect on the forge,
  teardown leaves no child process and no bound API port.
- The board the run reads comes from the real BoardReader wired by F1b2, replacing the 503 seam.
