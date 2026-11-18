# 033 · Interrupts and control messages

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 3 · Worker cycles | P1 | Runtime | M | Queue design (interrupts) |

## Problem

Pausing, terminating or redirecting a worker today means either waiting for its current LLM call to finish or tearing it down mid-step. There is no notion of urgency beyond a sort order.

## Goal

Urgent input reaches a working agent at a safe point. Control commands take effect quickly, without leaving half-applied side effects.

## Design (report section 8)

| Level | Examples | Handling |
|---|---|---|
| Control | pause, terminate, budget exhausted, user "stop" | Handled by the runtime, never by the model. Abort the agent loop with an `AbortSignal`, save state, change state. |
| Urgent | the user's answer to the agent's question, a direct message from the user, a re-plan from the PM or CEO | Inserted at the next **step boundary** (between tool calls) as a short note. The agent decides what to do. |
| Normal / Low | peer updates, replies, FYIs | Next turn's mail digest. |

## Tasks

- [ ] `control` lane messages are handled by the turn runner or scheduler directly, never claimed by the model.
- [ ] Pass an `AbortSignal` to every model call and tool. Tools must check it and clean up (for example, the execution runner kills the container).
- [ ] Step-boundary injection: use the per-step hook of the installed Mastra version (**check the API**). If there isn't one, the tool wrapper checks the urgent lane after each tool call and adds a note to the tool's result.
- [ ] Limit injections per turn so a stream of urgent messages can't starve the task.
- [ ] Tests with the fake backend: pause mid-turn, urgent answer arrives mid-turn, terminate during a tool call.

## Acceptance criteria

- `ai-office worker pause <name>` stops the worker within one step and leaves no half-written file (the write either happened or didn't).
- An answer from the user reaches a working agent before its turn ends.

## Related

- Depends on: [030](030-turn-runner-and-message-leasing.md), [031](031-scheduler-and-backend-limiter.md)
- Related: [012](012-isolated-execution-runner.md), [062](062-cli-live-commands.md)
