# 030 · Turn runner and message leasing

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 3 · Worker cycles | P0 | Messaging / runtime | L | C3 (reproduced), M1, M2 |

## Problem

- `BaseAgent.processQueue` peeks at the head of the queue, awaits the LLM call, then removes whatever is at the head **now**. A higher-priority message that arrives in the meantime is deleted without running, and the processed one runs again. This was reproduced: `PROCESSED low, REMOVED high, LEFT [low]`.
- A message whose handler throws is removed anyway. There is no retry, backoff or dead letter.
- Each message is one LLM call with the full history, so a burst of 5 notifications costs 5 calls.
- "Direct Message" requests skip the queue and start a second LLM call while the worker is already in one (`instance.ts:450-475`). Two calls then share the same history.

## Goal

An agent runs one **turn** at a time. A turn claims its input from the message store with a lease and acknowledges each message by ID.

## Design (report section 8)

- **Lanes:** `task` (delegated work, one item at a time), `mail` (informs, replies, questions; batched), `control` (handled by the runtime, see [033](033-interrupts-and-control-messages.md)).
- **Turn input:** the current task, if any, plus a mail batch of up to N messages or T tokens, ordered by `priority DESC, seq ASC` with aging (`effective = priority + floor(age_s / 60) * k`). FIFO is kept per thread.
- **Mail digest:** the batch is shown to the model as one markdown digest. The agent reports which messages it handled (a `mark_handled` tool or a structured field). Messages it didn't handle are released back to the queue.

## Tasks

- [x] `TurnRunner.run(agent)`: claim → build prompt → run the agent loop → commit (ack by ID, save conversation, emit `turn.*`) in one transaction where possible.
- [x] Claim with an atomic `UPDATE … WHERE seq IN (SELECT …) RETURNING *`. The lease is renewed while the turn runs, and an expired lease returns messages to `queued` (crash recovery).
- [x] Failure handling: `attempts++`, `available_at = now + backoff(attempts)` with jitter, `dead` after `max_attempts`, plus an inbox notice for the user.
- [x] Remove `BaseAgent.processQueue`, the in-memory `MessageQueue`, the per-agent `setTimeout` loops and the Direct Message bypass.
- [x] Concurrency tests: enqueue during a turn, crash mid-lease, priority aging, per-thread FIFO.

## Acceptance criteria

- The C3 reproduction processes both messages exactly once.
- Killing the daemon mid-turn and restarting re-delivers the leased messages.
- A message that always fails ends up `dead` after `max_attempts`, with an inbox notice.

## Related

- Depends on: [023](023-unified-message-model-and-store.md)
- Blocks: [031](031-scheduler-and-backend-limiter.md), [033](033-interrupts-and-control-messages.md), [034](034-async-worker-communication.md), [035](035-context-and-history-management.md)
