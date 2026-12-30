# ADR-030: Checkpoints You Choose

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-30

## Context

You approve a team and a plan, and then hear nothing until the project is completed
or something is wrong. For some work that is too late: a design that is wrong costs
everything that was built on it. The plan is in [the archive](../archive/phases-20-to-26.md),
phase 22.

A checkpoint is only worth something when it holds. A model that is told to wait
forgets it, or finds a reason not to. And the plan is text: the tasks are made after
you approved it, so the plan can't say which tasks come before a checkpoint.

## Decision

**What a checkpoint is**

- Something of one project, with an id (`C1`), when it comes, in your own words or
  from a short list, and whether the work waits for your approval. Without that, it
  only notifies you, and never holds any work: what waits, below, is only for one with
  approval. If the manager didn't say which tasks it is for, you hear of it when the
  project is completed.
- There are none by default. You add them when you create the project, with the plan
  or while it runs, and you can change and drop each until it is answered. Those the
  plan proposes have a reason, and count from when you approve the plan.
- The list is: the design, every milestone, the final result, and an amount of money.
  The first two are words that the office fills in for you.

**Where it is, in the work**

- The project manager says which tasks must be finished for it, once those are on the
  board. You can say so yourself, too.
- **Until then, no task is handed out.** So a manager that forgets it gets no work
  done, instead of work that you wanted to see first. It is told so with every task it
  makes, and when it still doesn't say it, you are asked.
- **This is for the next one only.** The tasks for a later one are often not known yet, so
  that one holds nothing back before its turn comes: when the one before it is answered.
  Little can run ahead of it, as until then only the tasks for the next one are handed
  out. The manager can name the tasks for a later one sooner, and is told to when that
  one comes earlier in the work.
- **One that you add while the work runs comes first,** as it may belong before what is
  under way. No task is handed out until the manager says which tasks it is for, or that
  it comes after another one. In that last case it waits for its turn, and you see that
  the manager said so. Writing its words anew has the manager asked again.
- **All other tasks wait,** those that are made later too, except what the tasks for
  the checkpoint depend on. The manager can name tasks that may go on meanwhile, and
  the checkpoint shows you which. Forgetting one costs time, and not your say.
- What the manager said can be made stricter by it after that, not looser: it can add
  tasks to look at, and take back that one may go on.
- A task that is in progress when you add a checkpoint goes on. One that was handed out
  and not started is taken back.
- With more than one, they come in an order: one whose tasks are part of those of
  another comes first, then the one you added last while the work ran, and else the
  lowest number. A later one never holds the tasks
  an earlier one needs, so two can't wait for each other.

**Reaching it**

- The board does it, when the last of its tasks is accepted or cancelled. A save point
  is made, and it is in your inbox as a plan is, with the changes since the checkpoint
  before it, or since the start. Tasks that were cancelled are named.
- **Every milestone** starts again after your answer: the manager says which tasks are
  for the next one. It ends when no tasks are left.
- **The final result** comes when the manager completes the project and the required
  checks passed, before the project counts as completed. Approving it completes the
  project and accepts its result, so you aren't asked the same twice. When there is work
  after it was reached, or a check fails, it comes again with that.
- **An amount** is counted by the office from what the models cost. When it is reached,
  no task is handed out any more; a turn that runs ends first. It needs models with a
  price. A budget still pauses the project; this only asks. It comes once: for a next
  amount you add another. It has no tasks, so a change that you ask for there is a
  task like any other, and the work goes on.
- A project can't be completed with one that waits for your approval. One that was
  never reached is asked about then.

**Your answer**

- *Approve*: the tasks that waited go on.
- *Ask for a change*, in your words: a task is made of them and added to those for the
  checkpoint, which comes again once it is accepted. It works, and is called,
  as with the result of a completed project.
- *Stop*: the project is paused, and the checkpoint stays unanswered. Cancelling is for
  good, and stays a choice of its own.
- Adding, changing, dropping and answering need the scope `approve`. No agent can do
  any of these. What an agent wrote is shown as its words.
- Going back to a save point opens a checkpoint again when a task for it is open again.

**How many a plan may propose**

- A setting, 2 at first and 0 for none, and a number per project that goes before it.
  Yours don't count.
- The manager gets the tools for checkpoints only where they are of use, as every tool
  costs tokens and a small model picks among them. With 0 it can't propose any.
- A benchmark runs with 0 and without your default: nobody is there to answer, and
  results have to stay comparable.

## Consequences

- A checkpoint costs time: with the standard rule nothing else goes on while it waits,
  unless the manager says so.
- A manager that names the wrong tasks makes it come too early or too late. You see the
  tasks it chose, and can change them.
- The work of one more tool call, in projects with a checkpoint only.

## Alternatives considered

- **Tell the manager to wait and ask.** Nothing to build, but it depends on the model,
  and most of all on the small ones.
- **Only the tasks that the manager names wait.** Less waiting, but one that is left
  out runs ahead of you, and nobody sees it.
- **A checkpoint as a task of yours on the board,** that others depend on. The board
  could hold it as it is, but a manager can change and cancel tasks and what they
  depend on.
- **Pause the project.** Simple and safe, but no other work goes on, and the workers
  leave their tasks halfway.
