# AGENTS.md — how harnesses work in this repository

Status: draft. This file is a skeleton; its rules are to be written and approved before the
first code phase.

## Who reads this

Every harness (coding agent) working in this repository. It is the operating guide: how to
take a change from a brief to a merged pull request, and what a harness may never do.

## The rules

To be written. Planned shape:

1. One owner per change; the owner names the base commit, the scope and the acceptance
   criterion in the brief.
2. Approach before code; reviewers answer once before the first line.
3. Small commits, each one building and passing the check command.
4. Pull request; CI on the exact commit; reviewers read that commit.
5. Evidence: every claim names the commit and the run that proved it.
6. Secrets: never in an argument, a log, a fixture or an error; files with `0600` or the
   environment of the one process that needs them.
7. Machines: never touch an installation, container, volume or service the harness did not
   create for the task.
8. Documentation changes in the same pull request as the behaviour they describe.

## How a change flows

To be written (brief, approach, commits, pull request, review, merge, evidence).

## Where the standards live

To be written. Planned: `docs/standards/` and `docs/adr/`.

## What a harness may never do

To be written (merge, tag, publish, rewrite history, touch another installation).
