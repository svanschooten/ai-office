# ADR-025: Lessons from Reviews

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-08, revised 2026-12-22  
**Depends on:** ADR-022, ADR-023, ADR-024

## Context

Send-back notes and failed checks say what went wrong, and that is lost when
the task is done. The same mistakes repeat on the next task and the next
project.

A lesson becomes part of what later agents are told, so a wrong one does harm
in every project after it. Two models drafted lessons from the same nine
review logs, three times each (2026-12-22, five logs from eval runs and four
written for it):

- From a review that says what is wrong, `qwen3.5-4b` and `qwen/qwen3.5-9b`
  both drafted useful lessons. The 4B model missed a clear one once.
- From logs with only reminders, waiting and blocked tasks there is nothing
  to learn. The 4B model still drafted lessons in 5 of 9 tries, the 9B model
  in all 9.
- Both gave bad advice at times, such as to start work before the tasks it
  depends on are done.

With existing lessons in the prompt (nine cases, three times each, asked in two
ways), the models did about as well, and the 9B model took 3.5 times as long:

| | 4B, a list | 4B, per mistake | 9B, a list | 9B, per mistake |
| --- | --- | --- | --- | --- |
| Covered already: nothing proposed | 9 of 9 | 9 of 9 | 9 of 9 | 9 of 9 |
| New: added | 5 of 6 | 6 of 6 | 6 of 6 | 6 of 6 |
| Turned down: left out | 2 of 3 | 2 of 3 | 3 of 3 | 1 of 3 |
| Close to one: that one widened | 0 of 6 | 3 of 6 | 1 of 6 | 3 of 6 |

Neither ever made one lesson of two. One change dropped what the old lesson
said. The office's embedding model scored the four repeats of a turned-down
lesson at 0.60 to 0.71, and nothing unrelated above 0.46. It missed most
lessons that were close in meaning but shared few words.

## Decision

**Opt-in.** The office drafts no lessons unless you turn it on, in
`config.yaml` or for one project. Without it no model is called and nothing
is proposed.

```yaml
lessons:
  enabled: false                # a project can set its own
  backend: lmstudio             # optional, with `model`: what drafts them;
  model: qwen3.5-4b             # else the lead manager's own
  max_per_position: 10          # optional; 10 is the default
```

**What they are drafted from.** When an opted-in project completes, the office
gathers the send-back notes and failed checks of tasks that were accepted
afterwards. Blocked tasks, tasks given back to go on with, and reminders are
left out. If nothing remains, no model is called and you hear nothing.

**Drafting.** One model call returns up to five lessons through a tool, and
none is a good answer. Each names the note or check it comes from and the
positions it is for. The office drops one whose source is not in the log. The
notes are marked as data (ADR-024). The model is asked for a short example where
one fits: in the evals of 2026-12-22 a coder followed a lesson with one in 3 of
3 runs, and the same lesson in words only in 2 of 3.

**Existing lessons come first.** The call also gets the lessons these positions
have, the proposals that wait, and the ones you rejected or removed. For each
mistake in the log the model names the closest of them and decides: covered,
turned down, a change to that one, or new. Only the last two become a proposal.

The office doesn't rely on that alone. It compares each proposal with the
lessons there are, with the local embedding model:

- One much like a lesson you turned down is dropped, and the event log says so.
- One much like an existing lesson is shown beside it, and you choose: add it,
  put it in the place of the old one, or make one text of both.

A proposed change is shown with the text it replaces, which stays until you
approve, as a model can leave out half of what the old one said. Models don't
tidy the list: you make one lesson of several in a client, by picking them and
writing the text.

**Nothing is written before you approve it.** Opting in lets the office draft
lessons, not use them:

- A draft is kept in the database as a proposal, and your inbox says that it
  waits. It is in no playbook, message or prompt, and no agent has a tool
  that reads or approves one.
- You decide on each lesson by itself, and see the note it comes from beside
  it. You can change its text first; what you approve is what is written, word
  for word.
- A rejected lesson is never written. One you don't decide on stays a
  proposal: there is no deadline, and no setting that approves by itself.
- Approving needs the `approve` scope, as for teams and plans, and both
  decisions are in the event log.

**Where they go.** An approved lesson is added to a `lessons` playbook, the
office's or the project's as you choose, under its position and with its source
project and task.

**Seeing and changing them.** Every client can list the lessons and the
proposals, with their position, source and dates, and edit or remove a lesson
at any time. They use the same API routes, so none has rules of its own:

- the command line: `ai-office lesson list`, `show`, `approve`, `reject`,
  `edit`, `merge` and `remove`;
- the web UI: a page of lessons, with the proposals on top;
- the office building: the lessons shelf in the library, which opens that page.

Reading needs the `read` scope and every change `approve`. What you write
yourself needs no second approval. A change is in the event log with the old
text, so it can be put back. The playbook is a file as well, and an edit there
counts the same.

**A limit.** A position has at most `max_per_position` lessons, the office's and
the project's together. At the limit, a new lesson can only be approved in the
place of one you pick. Lowering the setting removes nothing: the newest count, and the
clients show which are left out.

**How they reach a worker.** Small models seldom open a playbook (ADR-023), so
the message that hands out a task carries the lessons for its owner's position,
up to the limit. They are read when the task is handed out, so a lesson counts from
the next task on, also for workers hired before it.

## Consequences

- The office improves from its own reviews, and only by what you have read
  and approved.
- You have to look at each lesson. Drafting only from work that was mended
  keeps them few: most eval projects so far would give none.
- A wrong lesson you approve still spreads, so it shows where it came from
  and can be removed.
- Each task message grows by its lessons. The limit and the merging keep that
  small, at the cost of a choice from you once a position is full.
- Some lessons will overlap without the office seeing it, so the list needs a
  look from you now and then.
- The threshold for "much like" comes from few and made-up cases. It starts
  strict, at 0.5, and is to be checked on real lessons.
- Whether lessons make later projects better is not known yet. The test is
  the `library` eval with and without an approved lesson not to change the
  caller's data, a check `qwen3.5-4b` nearly always fails.

## As built (2026-12-22)

The lessons themselves are built, and drafting, approving and turning them down,
in the API, the command line and the web UI. The library floor has no room yet,
and opens the lessons page itself.

- `LessonBook` keeps the lessons as list items in the `lessons` playbook, on the
  registry that already reads, watches and safely writes playbooks. It changes
  only the lines of a lesson, so what else you wrote in the file stays.
- A lesson's id is a hash of its level, position and text. The file needs no
  ids, and a change to a lesson that was edited meanwhile finds nothing.
- A project's file adds to the office's, unlike other playbooks. Adding is
  limited per list; when the two together pass `max_per_position`, the
  project's go first and the office's oldest are left out.
- There is an `ai-office lesson add` as well, and no `show`: `list` and
  `proposals` show all there is, with the review note.
- Lessons you wrote reach workers without `lessons.enabled`: it is for drafting.
- What a review sends back, or a required check finds, is kept in
  `task_reviews` as it happens, as a task only holds its last note. This is
  done for every project, so one can opt in while it runs.
- A project's own choice is in the database (`PATCH /projects/{id}`), not in a
  file of the project: a folder from elsewhere can't opt itself in.
- Drafting is work in the CEO's queue, so it survives a restart. The reviews are
  marked as used together with saving the proposals: nothing is drafted twice.
- The model names an entry of the log by its id, not by quoting it, and a lesson
  is for the position whose work was sent back: the model doesn't choose one.
- It can change one existing lesson, not make one of several, as no model did
  that when tried.
- What you turned down or removed is read from the event log, which outlives a
  deleted project. A lesson removed from one project counts there only. One that
  is back in the list no longer counts.
- Approving marks the proposal first and then writes, so two answers can't both
  count; when the lesson can't be written, the proposal waits again.
- A change whose old lesson was edited or removed since is refused until you say
  what it takes the place of.
- An approved lesson is for the project it comes from unless you say otherwise,
  as a draft can be right there and wrong elsewhere. A change stays in the list
  of the lesson it is of.
- A token limited to some projects can approve only for a project, not for the
  whole office.
- Tried with `qwen3.5-4b` on six made-up logs, twice each: a proposal in 6 of 12,
  none for a mistake that was covered already, and one like a turned-down lesson
  dropped by the comparison. Of the drafts from a failed date test, one was wrong:
  it called every day 86,400 seconds, the mistake the test had found.
- In three eval projects with drafting on, one lesson was drafted, from a failed
  required check. It was right for its project only. From a review of the
  mistake that `library` nearly always has, all three drafts were partly wrong.
  With one of those approved, its wrong example cut, the check passed in 2 of 3
  runs, against none of 3 without a lesson and 3 of 3 with a right example.
