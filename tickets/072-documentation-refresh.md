# 072 · Documentation refresh

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 7 · MVP readiness | P1 | Documentation | M | Docs drift |

## Problem

- `README.md` and `TODO.md` describe commands and features that don't exist (`log`, `position list`, `worker show/terminate`, `team list`, a "git-like event log", sandboxing).
- ADR-004 (one database per worker) and ADR-005 (event log) will be superseded by [021](021-single-office-database.md) and [022](022-event-log.md).
- `ARCHITECTURE.md` describes the pre-MVP design.

## Tasks

- [ ] README: quick start (install, `start`, `backend add`, `project create`, approvals, `office watch`), security model, remote setup.
- [ ] Replace `TODO.md` with a pointer to `tickets/README.md`.
- [ ] `ARCHITECTURE.md`: layers, runtime (scheduler, turn runner, lanes), data model, event catalogue, sequence diagrams for the project lifecycle and worker communication.
- [ ] New ADRs: single database (supersedes ADR-004), event log implementation (updates ADR-005), turn-based runtime and lanes, API auth model, execution isolation.
- [ ] `SCHEMAS.md`: `role`, `messages`, `limits`, `execution`, `server`, `budgets`, template lookup order.
- [ ] A CLI reference generated from commander's help output, and the API reference from OpenAPI.
- [ ] Tutorial: "Your first AI.Office project" (TODO.md phase 10).

## Acceptance criteria

- Every command in the README runs as documented in an MVP build (checked by the e2e suite where possible).

## Related

- Depends on: most of waves 2–6
- Related: [073](073-mvp-acceptance.md)
