# 044 · Project lifecycle persistence and recovery

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 4 · Teams & projects | P0 | Reliability | M | O4, O5, O7, "graceful shutdown" and "crash recovery" in TODO.md |

## Problem

- Team proposals and analyses are only in memory. After a restart, a project waiting for approval can't be approved (O4).
- `resumeProject` re-runs analysis on executing projects (O5). Worker recovery loads every worker directory, not only the project's workers.
- `Daemon.stop()` calls `process.exit(0)` before in-flight requests and turns finish. Shutdown doesn't wait for workers.
- ADR "no magic auto-recovery": after a crash the user should review before execution continues, but nothing records that a crash happened.

## Goal

Stop, restart and crash leave every project in a well-defined state, and you decide when work continues.

## Tasks

- [ ] Save analyses and proposals ([021](021-single-office-database.md), [043](043-team-approval-overrides.md)).
- [ ] Graceful shutdown:
  - stop accepting turns
  - send a `control: pause` to running turns ([033](033-interrupts-and-control-messages.md)) and wait up to N seconds
  - close streams and the HTTP server, flush the database
- [ ] Startup recovery: expired leases go back to the queue. Projects that were `executing` at an unclean shutdown go to `paused` with the reason `recovered_after_crash`, plus an inbox item. `ai-office project resume` continues from the saved state.
- [ ] Workers are rebuilt from the `workers` table for active projects only, with their pinned template version.
- [ ] `ai-office project archive` moves a completed project to `archived`: workers are terminated, history is kept, and it becomes read-only.

## Acceptance criteria

- `kill -9` during execution, then a restart: the project is paused with an inbox item, and `resume` continues without re-analysis.
- `ai-office stop` waits for running turns (up to the timeout) and exits 0.

## Related

- Depends on: [021](021-single-office-database.md), [025](025-lifecycle-state-machines.md), [030](030-turn-runner-and-message-leasing.md)
- Related: [063](063-daemon-lifecycle.md)
