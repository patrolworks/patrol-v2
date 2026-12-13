# Delivery metrics

One row per pull request, per phase. The reviewer who returned a change records its
[retrospective](STANDARDS.md#delivery-retrospective) here, in the retrospective pull request that follows the fix
([Order](STANDARDS.md#how-the-standards-change)). When the phase is tagged, its table gets a total and one line on
what the next phase brief changes because of it. From F2 on, these rows are generated from Patrol's own problem
records.

Columns:

- **Returns:** reviews that ended in `RETURN`.
- **Blocking:** blocking findings across those reviews.
- **Classes:** [failure classes](failure-classes.md) hit.
- **Repeats:** blocking findings in a class seen before, here, in an earlier pull request or in v0, over all blocking
  findings.
- **Causes:** absent, weak, not delivered, violated.

## F0

| PR | Returns | Blocking | Classes | Repeats | Causes | Process actions | State |
| --- | --- | --- | --- | --- | --- | --- | --- |

## The v0 baseline

v0 is the archived predecessor. Its record is the baseline this project measures against.

| v0 phase | Returns | Blocking | Repeats | Causes |
| --- | --- | --- | --- | --- |
| 0.0.3 (2 pull requests) | 4 | 11 | not recorded | not recorded |
| 0.0.4 (5 pull requests) | 12 | 32 | 24/32 | absent 5, weak 8, not delivered 13, violated 6 |
| 0.0.5 (PR #24, not merged) | 3 | 8 | 7/8 | classes 1, 6, 10, 13, 17, 21, 23 |

**What the baseline says:**

- Most blocking findings were repeats.
- The leading cause was **not delivered**: the rule existed and did not reach the author at the point of writing.
- Three of the six **violated** findings in 0.0.4 passed a reviewer and were caught by a second opinion.

**What this repository changes because of it:**

- every brief names its classes with where to look;
- every pull request is read by two reviewers;
- every fix line carries a negative proof;
- the classes become structured data that Patrol counts itself.
