# ADR-032: Routines

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2026-12-30

## Context

Some work comes back: a report every Monday, a check of the links each morning. ADR-003
asks you before work starts, and ADR-031 has you start each small job. With a routine you
aren't there when it starts, so what you agreed to beforehand has to be enough.

## Decision

**You approve a routine once**

- A routine is what to do, a folder, a schedule and a budget per run. Each run is a small
  job or a project like any other, so its usage, budget, save points and messages are too.
- Adding one is your approval of all its runs, and needs the scope `approve`. No agent can
  add or change one. For a project it has to have a budget, as the office then approves the
  team and the plan of each run itself. A small job falls back on `budgets.job`.
- What a run asks still comes to you: questions, staff, and a team or plan that can't be
  approved. The office never answers in your place. You aren't notified of a team or plan
  that the routine approves.
- A project it starts has the checkpoints of any new project (ADR-030): your default ones
  and those of its plan. You chose them for a reason, so a run waits for you at each, and
  no other starts beside it.
- Positions, playbooks and checks in the folder change what agents may do. You accept them
  as they are when you add the routine. When they differ later, a run fails until you have
  looked at them again, also when a run itself wrote them.

**When it runs**

- At times of the day, on every day, days of the week or days of the month, by the clock of
  the office's computer. Day 31 is the last day of a shorter month. There is no cron syntax:
  few people read it, and it can say much that nobody means.
- What was missed because the office was off is done once, when it is on again.
- One run at a time. While the last one is at work, the next is skipped, and the history
  says so. The office writes a run down before it starts it, so after a crash it may miss
  one but doesn't do one twice.
- While something else is at work in the folder, another routine or a project of yours, it
  stays due and starts when that is done. That is no failure.
- The project or job of an earlier run is archived when the next starts, as a folder has
  one project and you don't want a list with one of every day. Files and history stay.

**When it goes wrong**

- A run that fails, one that can't be started, and one that is skipped as the last waits
  for you each count. After three in a row the routine stops and tells you. A run that
  completes starts the count again; one you cancel doesn't count, and neither does a skip
  because work took long.

## Consequences

- The office has to be on. It doesn't wake a computer that sleeps.
- A routine spends without asking. What it can cost is its budget times its runs, and the
  history has what each did cost.
- When the clocks change, a time that is skipped that night comes an hour later, and one
  that is there twice is used once.

## Alternatives considered

- **The scheduler of the system** (cron, Task Scheduler). It differs per system, can't see
  whether the last run is done, and needs a token that may approve.
- **Do each run that was missed.** After two weeks away you would come back to fourteen of
  the same reports.
- **Keep one project and give it new work.** Its history and budget would grow without end,
  and what one run cost would be hard to tell.
