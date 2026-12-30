# ADR-031: Small Jobs

[All decisions](../../DESIGN.md)

**Status:** Accepted
**Date:** 2026-12-30

## Context

"Summarize the files in this folder" went the way of a website: the CEO analyses it, you
approve a team, a manager writes a plan, and you approve that. That takes minutes, tokens
and two decisions, for work that one worker does in one go. ADR-016 puts a project manager
in every team, and ADR-003 asks you before work starts.

## Decision

**A small job is a project of one worker**

- It is a `Project` with the kind `job`, without an analysis, a team record or a plan. So
  usage, budgets, events, save points, pausing, cancelling, accepting and changing are the
  same code, and every client that shows projects shows it.
- Its worker owns the one task on its board, which is what you wrote. There is no project
  manager, and nothing that asks for one runs: no reports, no replacement, no lessons.
- Starting it is your approval. It needs the scope `approve`, as creating a project does,
  and asks before it uses positions, playbooks or checks that are in the folder already.
- The worker is the `assistant`, a position that is in no team, or one you name.

**What the CEO may say**

- With the team it proposes for a new project, the CEO may say that one worker can do it
  all. You choose: approve the team, or `ai-office job from-project`. That is open for any
  project whose team waits for approval, also when the CEO doesn't say so.
- The office passes it on only for work of low complexity, without checkpoints, and not for
  what was a job already or whose team you sent back.
- The worker gets your words and your answers, not the CEO's version of them. The document
  that the CEO wrote stays, as you may have written in it, and says how the work is done.

**When it ends**

- The worker hands it in, and the required checks of the folder pass. Then it is done, and
  what the worker wrote is in your inbox. Nobody reviews it but you, and the worker knows.
- When the worker can't go on, or its checks or turns keep failing, the job stops and you
  are asked. You answer and it goes on, or you make it a project.
- A job that becomes a project keeps its id, files, save points and usage. The worker
  leaves, its budget no longer counts, and what it wrote last is quoted in `project.md` for
  the CEO, who then proposes a team as for any project.

**Its limits**

- `budgets.job` goes in place of `budgets.project`, 500,000 tokens at first. A job has a
  limit out of the box, as you don't see a plan of it before it spends.
- It has no `project.md`, and doesn't take the folder's name: many jobs can be done in one
  folder, after each other, also in that of a project that has ended. Not beside a project
  or job that is at work there, as they would change each other's files.

## Consequences

- The quality is that of one worker: no second one looks at it. For work that matters, a
  project is better, and `ai-office job to-project` is always there.
- Code that expects a project manager has to ask for the kind first.

## Alternatives considered

- **A team of one, approved by itself.** A manager would still plan and review, and that is
  most of what a small job costs.
- **A record of its own beside projects.** Cleaner to read, but usage, save points, events
  and each client would need a second road for the same things.
- **Let the CEO decide which road to take.** It costs a model call before every job, and a
  small model guesses. It may only say so with its proposal; you choose.
