# 032 · Usage tracking and budgets

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 3 · Worker cycles | P0 | Capacity / cost control | M | No cost tracking, O2 (unbounded spend) |

## Problem

There is no record of tokens or cost and no budget. A project can loop forever (O2) without anyone noticing. `PositionLimitsSchema.token_budget_per_project` exists but isn't enforced.

## Goal

Every LLM call is metered. Projects and workers have budgets, and running out of budget pauses work and tells the user, rather than failing silently or spending without limit.

## Tasks

- [ ] A `usage` row per LLM call: backend, model, worker, project, turn, input/output/cached tokens, duration, estimated cost (from optional `pricing` in [024](024-backend-service.md)).
- [ ] Budgets: per project (`tokens` and/or `cost`, from the team approval or a default in `config.yaml`), per worker per turn (`max_steps`, `max_tokens`), and a global daily cap.
- [ ] Soft limit at 80%: event plus inbox notice. Hard limit: the scheduler stops scheduling the project, which goes to `paused` with the reason `budget`. The user can raise the budget and resume.
- [ ] A per-turn guard: `maxSteps` and a token ceiling on the agent loop, so a single turn can't run away.
- [ ] API and CLI: `GET /api/v1/usage?project=&since=`, `ai-office backend usage`, `ai-office project show` includes spend versus budget.

## Acceptance criteria

- A scripted infinite loop with the fake backend stops at the project budget and the project is paused with an inbox notice.
- Usage totals match the sum of fake-backend token counts.

## Related

- Depends on: [031](031-scheduler-and-backend-limiter.md)
- Related: [043](043-team-approval-overrides.md) (budget set at approval), [054](054-event-stream.md)
