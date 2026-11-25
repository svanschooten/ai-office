# 034 · Asynchronous worker communication

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 3 · Worker cycles | P0 | Messaging | M | O3, M1, M2 |

## Problem

- `ask_worker` keeps the asking worker's LLM call open for up to 60 seconds while it waits. That holds a capacity slot doing nothing, and two workers asking each other could deadlock. That is why peer messages skip the queue today.
- Pending requests are an in-memory `Map` and are lost on restart.
- The CEO queues worker `request`/`delegate` messages as `EXECUTE_TASK`, which its `handleMessage` ignores without a log entry (O3). A worker asking the CEO always times out.
- Position addresses (`worker:coder`) are sent to every worker in that position, and the first answer wins.
- Worker replies to the CEO carry no `metadata.projectId`, so the CEO can't link them to a project (part of O1).

## Goal

Workers communicate through the message store only. Asking a question ends the turn, and the reply wakes the asker.

## Tasks

- [x] `ask` tool: send a `request`, record `waiting_on: <messageId>` (and the task it belongs to), and **end the turn**. The worker goes to `waiting` with the reason `reply`.
- [x] The reply (`reply_to`) wakes the asker. It arrives in the mail digest next to the original question.
- [x] Timeout: a scheduled `control` message ("no reply from Bob after 10 minutes") wakes the asker so it can decide what to do.
- [x] `notify` tool (inform, no reply expected) and `respond` tool (reply by message ID). Peers can still ask each other technical questions directly (ADR-016).
- [x] Address resolution from [023](023-unified-message-model-and-store.md). `ask` to a position chooses **one** worker (the least busy), not a broadcast.
- [x] Every message carries `project_id` and `thread_id`, set automatically by the runtime, not by the model.
- [x] The CEO and PM handle `request` intents explicitly. Unknown message types are logged and moved to `dead`, never dropped silently.

## Acceptance criteria

- Two workers asking each other questions at the same time both get answers (no deadlock, no bypass).
- A question to a position gets exactly one answer.
- Restarting the daemon while a worker is waiting for a reply keeps the wait and delivers the reply.

## Related

- Depends on: [030](030-turn-runner-and-message-leasing.md), [023](023-unified-message-model-and-store.md)
- Related: [040](040-project-manager-role.md), [045](045-message-templates.md)
