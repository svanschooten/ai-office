# 025 · Explicit lifecycle state machines

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 2 · Foundation | P0 | Architecture | M | O4, O5, O7, scattered status logic |

## Problem

- `project.status = '…'` is assigned in 15 or more places with no rule about which transitions are allowed:
  - `resumeProject` on an executing project sends it back to `analyzing` (O5)
  - `rejectTeam` sets the project to `failed` but never saves it (O7)
- Worker status is stored in two places. `config.status` stays `active` forever, while the database state switches between `active` and `idle`. `checkProjectProgress` reads the stale one.
- There is no `archived` state (needed for the archive floor later) and no `blocked` or `waiting` state for workers.

## Goal

Projects, teams and workers have explicit transition tables. Every transition is validated, saved and emitted as an event in one place.

## Tasks

- [x] `src/core/lifecycle/`: transition tables and a `transition(entity, event)` function that returns the new state or throws `InvalidTransition`.
- [x] Project states: `draft → analyzing → proposed → staffing → planning → awaiting_plan_approval → executing → completed → archived`. From most states: `paused`, `failed`, `cancelled`.
- [x] Team states: `proposed → approved → active → disbanded`.
- [x] Worker states: `hired → idle ⇄ working`, plus `waiting` (blocked on a reply or a capacity slot), `paused`, `terminated`.
- [x] One `LifecycleService` applies the transition, saves it and emits the event in a single database transaction.
- [x] Remove every direct status assignment. Worker status lives only in the `workers` table.
- [x] `resume` returns the project to its saved pre-pause state.

## Acceptance criteria

- `grep -rn "status = '" src` only matches the lifecycle module.
- Resuming an executing project continues execution and doesn't re-run analysis.
- An invalid transition returns a 409 from the API.

## Related

- Depends on: [021](021-single-office-database.md), [022](022-event-log.md)
- Blocks: [044](044-project-lifecycle-persistence.md), [031](031-scheduler-and-backend-limiter.md)

## Notes

- `config.status` on a worker's YAML/JSON config is a legacy field. Nothing reads or writes it any more; the status lives only in the `workers` table.
- Old state names are renamed by migration 003 (`awaiting_approval → proposed`, `forming → approved`, `planning → active` for teams; `approved → staffing`, `deleted → cancelled` for projects; `active → idle` for workers).
- Migration 003 also sets `paused_from` for projects that were already paused: from the event log (022) when it recorded the pause, else from the team's state (a staffed team resumes to `executing`). Projects imported from the pre-021 stores had no saved team, so they resume to `analyzing`.
- A team's status changes only through the operation that leads there. `PATCH …/team {status}` with `approved` approves and staffs the team, and `disbanded` rejects a proposal or disbands the team of a project that has ended. `active` is set only by the CEO. Rejecting or disbanding the team of a running project is a 409.
- The worker events `pause`, `resume`, `wait` and `wake` are in the table but nothing sends them yet: [033](033-interrupts-and-control-messages.md) pauses workers and [031](031-scheduler-and-backend-limiter.md) makes them wait for a slot. Until then a worker ignores an event its state doesn't allow (it logs it at debug level).
