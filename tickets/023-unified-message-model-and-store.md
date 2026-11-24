# 023 · Unified message model and store

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 2 · Foundation | P0 | Messaging | M | M1, M3 (IDs), C3 (store side) |

## Problem

- There are two message models: `Message` (bus) and `AgentMessage extends Partial<Message>` with `payload: any`. Each agent translates between them.
- Messages are held in six overlapping places: office `inbox`, office `questions` ("legacy"), office `message_queue`, worker `inbox`, worker `message_queue`, and in-memory arrays. About 100 lines of identical SQL are duplicated between `office.ts` and `connection.ts`.
- The bus (`DefaultMessageBus`) is in-memory and fire-and-forget. Messages to an address with no listener are dropped with a warning.
- Message IDs are `Date.now()` plus 3 random characters, built by hand in 17 places.
- Messages are ordered by ISO `createdAt` strings, so two messages from the same millisecond have no defined order.

## Goal

One `Message` type, one `messages` table, and delivery that works whether or not the recipient is online.

## Tasks

- [x] `src/core/message.ts`: one type with `id` (`randomUUID`), `seq`, `thread_id`, `reply_to`, `from`, `to`, `lane` (`task | mail | control`), `intent`, `subject`, `markdown`, `priority`, `project_id`, `metadata`.
- [x] A `messages` table holding both the message and its delivery state (`status`, `attempts`, `available_at`, `lease_until`), as designed in report section 8.
- [x] `MessageService.send()`: validates the address, writes the row in one transaction, emits `message.sent` and wakes the scheduler. There is no direct call into the recipient's handler.
- [x] Address resolution: `worker:<id>`, `worker:<name>`, `position:<id>@<project>` (resolved to concrete workers at send time; a broadcast creates one row per recipient), `pm:<project>`, `ceo`, `user`.
- [x] Migrate the inbox, questions and per-agent queues to the new table. The user's inbox is simply `to = 'user'`.
- [x] A `newId()` helper. Remove every hand-rolled ID.

## Acceptance criteria

- A message sent to a worker while the daemon is down for a restart is delivered after the restart.
- One table answers "what is in X's queue" and "show the board for project P".

## Related

- Depends on: [021](021-single-office-database.md)
- Blocks: [030](030-turn-runner-and-message-leasing.md), [034](034-async-worker-communication.md), [045](045-message-templates.md), [054](054-event-stream.md)

## Notes

- `messages` arrives as migration 004, after the lifecycle states (025, migration 003). It copies each agent's inbox row with the agent as recipient. A message that several agents received keeps its id once; the other copies get `<id>@<owner>`. A message still in an old agent queue is open again, even if the old CEO had marked it completed on arrival.
- A message that is the CEO's own work stays open in the CEO's queue until it has been handled; only a worker's question for the user changes status on arrival (`awaiting_user`).
- `worker:<position>` (a worker's role) resolves to the workers in that role: in the sender's project when a worker sends it, in every project when the CEO or the user does. Each recipient gets its own row.
- Worker ids are `worker-<uuid>`. Workers hired earlier keep their `worker-<name>-<ms>` ids.
- Until [030](030-turn-runner-and-message-leasing.md), `MessageService` still hands a stored message to the recipient's in-process handler (started, not awaited). The row is written first, so nothing is lost, but an agent can still run several turns at once (M2). 030 replaces this with leasing by the turn runner.
