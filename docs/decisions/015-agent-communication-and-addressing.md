# ADR-015: Agent Communication and Addressing

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-06-02

## Context

Agents in a team need to collaborate. Initially, they didn't have a reliable way to:
1. Know who their teammates are (names, IDs, and positions).
2. Contact a teammate without knowing their exact unique ID.
3. Respond to specific messages in their inbox.

## Decision

Implement an enhanced communication system:
- **Teammate Directory:** CEO provides a list of all team members (Name, Position, ID) in the initial planning instructions.
- **Dual Addressing:** Support both unique `worker:${id}` and position-based `position:${position}` addressing on the Message Bus.
- **Smart Routing:** The `ask_worker` tool automatically resolves whether to use ID-based or position-based addressing.
- **Explicit Responses:** Both workers (via the `respond` tool) and human users (via the `ai-office message reply` CLI command) can reply to any message in their inbox, linking the response via `replyTo`.
- **Self-Filtering:** The CEO filters out each worker from their own teammate directory to prevent agents from asking themselves questions.
- **Immediate Message Handling:** ~~Critical messages like peer-to-peer requests (Direct Messages) bypass the worker's internal task queue and are handled immediately to prevent deadlocks during collaborative phases.~~ Superseded by tickets 030 and 034: every message goes through the worker's turns, one at a time. `ask_worker` doesn't wait: it ends the turn, and the reply wakes the asker with its task.
- **Ordered Shutdown:** The CEO agent ensures all workers are terminated before unregistering the `ceo` address from the Message Bus, allowing workers to send final notifications during shutdown.

## Rationale

- **Robustness:** Position-based addressing allows agents to collaborate even if they don't know the exact random ID of their peer.
- **Clarity:** Directory info in instructions reduces "guessing" by the LLM.
- **Traceability:** Linking responses to original messages maintains conversation context.

## Consequences

**Positive:**
- Significantly reduced "No endpoint registered" errors.
- **Natural Collaboration:** More intuitive interaction patterns between agents.
- **Deadlock Prevention:** Immediate handling of peer messages allows agents to collaborate even when they are busy with long-running tasks.
- **Clean Shutdown:** Reduced warnings and race conditions during system stop.
- **Better support for multiple workers in the same position (broadcast to position).

**Negative:**
- Position-based broadcast might lead to duplicate work if not managed by the agents.
