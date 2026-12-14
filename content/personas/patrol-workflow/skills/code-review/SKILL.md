---

name: code-review
description: Use when scoring a code change candidate against the rubric.
---

# Code review

1. Read the rubric (`.patrol/rubric.json`, also summarized in the task) and examine the change in
   `.patrol/inputs/patch/changes.patch.txt` (and `.patrol/inputs/build-report/build-report.md`) against
   `.patrol/inputs/plan/plan.md`, `.patrol/inputs/spec/spec.md` and the repository at `expected_head_sha`, which
   contains the change.
2. For every category of the rubric, give an integer from 0 to 4 using its anchors, and one line of evidence
   (`file:line` or a quote). Use every category, and no other.
3. Score 4 only when you found nothing to improve in that category and can point to concrete evidence; any score of
   3 or less needs at least one finding in that category, and a 4 has none. Severities: `blocking` (must be fixed before
   merge; needs a `location`), `major` (should be fixed), `minor`. Material gaps only, not style preferences.
4. Do not compare with other candidates, do not decide approval, do not guess who wrote it.
5. If you cannot evaluate at all (an input is missing or unreadable), return `blocked` with the concrete `prerequisite`.
