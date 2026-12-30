# ADR-026: What a Worker Remembers Between Turns

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-09

## Context

Within a turn, a worker's model sees every tool call and its result: the
files it read, the commands it ran, the pages it fetched. After the turn,
only two entries go into the worker's conversation history: the input that
woke it, and its final answer (the `conversation` of a turn's result in
`packages/daemon/src/agents/worker/instance.ts`). The tool calls and their results are dropped. Until now this was
how the code behaved, not a recorded decision, and it can look like a bug
when a worker reads the same file again in its next turn.

## Decision

- The history holds what was said and done, not what was looked at. A turn
  stores its input and its final answer, followed by one line naming the
  calls that changed something (see *Amended* below), and nothing else.
- What a worker needs to keep, it has to put somewhere: in the project's
  files, in its answer or hand-in, in the project document, or in its notes
  (`write_note`).
- Tool results that must reach a later turn are read again, from where they
  are now.

Why:

- **Prompt size.** Tool results are the bulk of a turn: whole files, command
  output, web pages up to the policy's byte limit. Kept, they would fill
  `limits.max_context_messages` within a few turns and make summaries run far
  more often.
- **Prompt caching.** The history grows only by two entries a turn between
  summaries, so it stays a stable prefix that providers cache.
- **Staleness.** A file read three turns ago may have changed since,
  teammates' work included. Reading it again gives what is true now.
- **Untrusted text.** A web page or a file can carry instructions. Dropped
  after the turn, it can't keep steering later turns. This holds today,
  before the marking of ADR-024.

## Consequences

- A worker repeats some reads across turns, which costs tokens and tool
  calls. The cached history stays cheap; the repeated reads come after it,
  so they are paid in full.
- A turn that ends in the middle of exploring, for example at its step
  limit, loses what it found unless the worker wrote it down. A fuller habit
  of recording findings belongs in the playbooks (ADR-023).
- The answer is the summary of a turn: a worker whose answer says nothing
  of what it did leaves its future self, and the summarizer, nothing to go on.
  The shared instructions therefore ask every worker to end each turn with
  one or two sentences on what it decided and why.
- Revisit if evals (roadmap phase 1) show workers losing work between turns:
  keeping a short digest of each tool result would be the first step, not
  the results themselves.

## Amended 2026-12-09: the answer says what the turn did

The first eval runs showed the cost of an answer that says nothing. With
`qwen3.5-4b`, 7 of a project manager's 13 answers were empty. Its history
held each hand-in ("Task T1 is ready for review") but not the accept that
followed, so later turns accepted finished tasks again, up to four times
each.

So the stored answer now ends with a line such as
`(Done in this turn: task_update(task_id: T1, status: done); respond(messageId: 8c9b35f4, response: Yes: touching…).)`.
It names each call that ran without error and changed something, with the
arguments that tell it apart, clipped
(`packages/daemon/src/agents/worker/turn-actions.ts`). Lookups (`read_file`,
`task_list`, …), `mark_handled` and failed calls are left out, and results
are still dropped: the line records decisions, not what was read, so the
reasons above hold. It costs a few dozen tokens a turn and goes into the
summaries with the answer.

## Amended 2026-12-10: the office keeps the record, not the answer

Kept in the model's own answers, the record was copied. In an eval run,
the project manager wrote `(Done in this turn: task_update(task_id: T2,
status: done); …)` as its answer in four turns without calling a tool: T2
stayed in review, its hand-in came back three times, and those turns took
23% of the project manager's tokens. A small model reads its earlier answers
as the way to answer, and a line that looks like a tool call is easy to
repeat instead of making one.

So the record is kept beside the answer, in the history entry's metadata,
and the answer is stored as the model wrote it. The context opens the
message after that answer with the record, in the office's voice and in
plain words: `[Office record] In your previous turn you called: task_update
with task_id T1, status done. These ran; don't repeat them unless something
changed.` (`packages/daemon/src/runtime/conversation-context.ts`). The
summaries get it on a line after the answer, the note of work in other
threads shows it with the answer, and the history API returns it as
`actions`. Entries stored before this change keep the old line in their
text.
