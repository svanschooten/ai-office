# ADR-019: A Turn-Based Runtime with Lanes

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-11-22

## Context

Agents ran several model calls at once, direct messages skipped the queue,
failed messages were dropped, and nothing limited load or spend.

## Decision

- All communication is a stored message in a lane: `task`, `mail` or `control`.
- An agent works in turns, one at a time. A turn leases its input and commits it
  in one transaction. Delivery is at least once.
- One scheduler gives turns, fairly across projects, within per-backend limits
  and budgets. It is event driven; nothing polls.
- Asking another agent ends the turn; the reply wakes the asker.

## Consequences

- Restarts and crashes lose no message.
- A retried turn may repeat an effect; the agent is told it is a retry.
- No deadlocks between agents, at the price of an extra turn per question.
