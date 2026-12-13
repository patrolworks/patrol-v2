## Summary

<!-- What changes and why, in two or three sentences. Link the brief and the phase. -->

## Rules touched

<!-- A3, A11, T4, ... Link each rule in docs/standards/. -->

## Failure classes checked

<!--
First the classes the brief named, then any other that applies:
the number, and one line on how the change avoids it.
-->

## Inheritance

<!--
The ADR 0001 rows this change ports or rewrites, or "none".
A mechanism that replaces its source names any threat it leaves open.
-->

## Seen red

<!--
One row per acceptance or fix line: the line reverted (prove <file:line>) or the injected failure,
the test, and the red result. A condition added in answer to any review is a fix and gets its own row.
-->

| line or injected failure | test | red result |
| ------------------------ | ---- | ---------- |

## Evidence

<!-- CI checks this section: name the head SHA after every push (T13). Then the CI run of that SHA. -->

- Head:
- CI run:

## Lesson and retrospective (if fixing a returned review)

<!--
The Lesson or the Seen again line added under docs/standards/STANDARDS.md#lessons, or "none". CI refuses free prose
(T16): cite the entry as a backticked text that appears in the Lessons section, or as a path#anchor under it, one
"- Lesson:" or "- Seen again:" line per claim.
-->

## Follow-ups

<!-- Issues opened for findings that do not hold the merge, or "none". -->
