# ADR-022: Checks on Hand-In

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-08

## Context

A project manager accepts or sends back a task by reading the files it wrote.
With small models that review is weak: it cannot run the tests, and it
misses what does not show by reading. The sandbox to run them is already
there.

## Decision

- A project defines its checks in `<project>/.ai-office/checks.yaml`: an id, a
  command, a timeout and whether it is `required`. A position can bring
  defaults (`checks:` in the template). The file joins the forbidden paths, so
  a worker cannot weaken the checks it is judged by.
- `task_create` may name the checks that apply to a task; without a list, all
  of them apply.
- On `task_submit`, the board runs the checks in the execution sandbox (the
  project's image, no network) one after another. Their exit code and the
  tail of their output (4 KB each) are stored with the submission and sent
  with it to the reviewer, and recorded as a `task.checks` event.
- A failed required check sends the task straight back to its owner with
  the output, without the manager. After three such bounces the task goes to
  the manager with the failures. Automatic bounces do not count against the
  one send-back a review allows.
- The manager cannot accept a task whose latest required checks failed. It
  can send it back, cancel it, or escalate.
- Without a sandbox, checks are reported as not run, never as passed.

Settled while building it:

- The checks run inside the worker's `task_submit` call, before the board
  changes: the board makes one change at a time and can't wait for minutes.
  The worker reads the failure as the tool's error and can go on in the same
  turn. A crash loses nothing: the task was never handed in.
- What ran is stored with the task, the number of bounces included. They start
  over when the manager sends the task back or gives it to someone else.
- Failed checks run again when the manager accepts the task, so neither a wrong
  check nor one that failed for its surroundings can block a task for good.
- A review that can't be decided wakes the manager again and again. After three
  refusals the task is blocked and the user, who can mend the checks, is told.
- The time a tool takes doesn't count for the deadline of the model call it
  runs in: checks may take longer than a model may.
- A file that keeps the sandbox from running, which code in it can make, fails
  the checks; otherwise it would switch them off.
- A check that couldn't start (no image, a broken `checks.yaml`, an id that is
  gone) is not run rather than failed, so it doesn't block a task either.
- A manager can plan a task without checks, or cancel the one that fails them.
  With a real model it did both, and the project was completed with work no
  check had passed. So the required checks run again, on the result, when the
  lead completes the project: nothing done to the tasks gets around that. The
  user is told when they fail, and at completion which tasks went without.
- A manager can also change the checks of a task later, with `task_update`. A
  small model forgot to leave the check of a web page out of the tasks for its
  text and design, noticed, and had no way to mend it: the project was stuck.
  It gets around nothing, as the required checks still run on the result.
- Workers can change the files a check runs. One rewrote the script of a check
  so that it never ended, and no work could pass after that, without a word.
  Refusing the change would stop a project that is about those files, so the
  office only tells, for the scripts that the command runs. It can't know who
  changed one, so the user can accept it, and nobody is told to put it back.

## Consequences

- Reviews rest on evidence. A small model reads "3 tests failed" instead of
  judging code.
- Each hand-in costs sandbox time. Timeouts and the bounce cap keep that
  bounded.
- Checks only help where a command can tell; writing tasks keep the read
  review.
