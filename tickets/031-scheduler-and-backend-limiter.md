# 031 · Scheduler and backend limiter

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 3 · Worker cycles | P0 | Capacity management | L | No rate limiting or capacity management, O2 |

## Problem

- Nothing reads `max_concurrent_teams`, `max_workers_per_team`, `max_total_workers` or `idle_timeout_minutes`.
- There are no per-backend limits. Every worker calls its model whenever it has a message, so a local Ollama queues requests or runs out of memory, and API backends hit their rate limits.
- Each agent drives itself with `setTimeout`, so nothing has an overview of who is running.
- The CEO's progress monitor nudges idle workers every 60 seconds forever (O2). Its `setInterval` is never cleared.

## Goal

One scheduler decides which agent runs a turn next, within configured capacity, fairly across projects.

## Tasks

- [ ] `Scheduler`, woken by `message.sent`, `turn.finished`, `budget.*` and timer events, not by polling. It picks **runnable** agents: they have claimable input, aren't running, aren't paused, their project is active and they have budget left.
- [ ] Fairness: round-robin across projects, then by priority within a project.
- [ ] `BackendLimiter` per backend:
  - a semaphore for `max_concurrent` (e.g. matching `OLLAMA_NUM_PARALLEL`)
  - token buckets for `rpm` and `tpm`
  - updates from rate-limit response headers (`Retry-After`, `x-ratelimit-*`)
- [ ] An agent waiting for a slot is in the `waiting` state with the reason `capacity`. This is visible in the CLI and the API (and later as the coffee-machine queue in the game).
- [ ] Hiring checks `max_total_workers` and `max_workers_per_team`. Project activation checks `max_concurrent_teams`; excess projects queue.
- [ ] `features.auto_terminate_idle_workers` and `idle_timeout_minutes` are enforced by the scheduler.
- [ ] Remove the CEO progress monitor. Stalls are detected by [041](041-task-board-and-completion.md).
- [ ] Config: `scheduler.max_parallel_turns` (global cap) and per-backend limits from [024](024-backend-service.md).

## Acceptance criteria

- With `max_concurrent: 1` on a backend, never more than one call to it is in flight (checked with a fake backend).
- Two busy projects get alternating turns.
- No `setInterval` or self-scheduling `setTimeout` remains in the agent code.

## Related

- Depends on: [030](030-turn-runner-and-message-leasing.md), [024](024-backend-service.md), [025](025-lifecycle-state-machines.md)
- Blocks: [032](032-usage-tracking-and-budgets.md), [033](033-interrupts-and-control-messages.md)
