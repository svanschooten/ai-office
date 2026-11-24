# 022 · Event log as the system backbone

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 2 · Foundation | P0 | Architecture | M | Dead feature: event log (ADR-005) |

## Problem

ADR-005 promises an append-only, verifiable audit trail. In practice `event_log`, `logEvent` and `exportEventLog` exist in the worker database but are never called. Nothing records what happened, so there is no history for debugging, no audit trail and nothing to stream to clients.

## Goal

Every meaningful state change is written to one `events` table. The same events drive the audit trail, `office watch` in the CLI, and the API stream.

## Tasks

- [x] `events(seq INTEGER PRIMARY KEY, ts, type, actor, project_id, worker_id, data JSON, prev_hash, hash)`. The hash chain (`sha256(prev_hash || canonical(event))`) provides the tamper evidence ADR-005 describes.
- [x] Typed event catalogue in `src/core/events.ts`:
  - `project.*`, `team.*`, `worker.*`
  - `message.sent`, `message.delivered`, `message.failed`
  - `turn.started`, `turn.finished`
  - `llm.call`, `tool.call`
  - `budget.*`, `position.updated`, `config.updated`, `api.mutation`
- [x] An `EventBus` that commits the event to the database first, then notifies in-process subscribers (scheduler, stream).
- [x] `ai-office events verify` checks the hash chain. `events export --format jsonl|yaml` exports it.
- [x] Retention: keep everything by default. `logging.retention_days` applies to log files, not events.

Notes:

- `events` arrives as migration 002 in `office.db` ([021](021-single-office-database.md)).
- Types for `budget.*` and `position.updated` are in the catalogue; tickets [032](032-usage-tracking-and-budgets.md) and [042](042-template-registry-and-hot-reload.md) emit them.
- `api.mutation` uses actor `api` until [051](051-authentication.md) adds token identities. Backend changes record the backend id and action, never values.
- `events verify` and `events export` read the local `office.db` directly, so they work while the daemon is down. They never migrate it; a database without the `events` table has no events.
- Removing the newest events can't be detected from the log alone; `events verify` prints the head hash to compare against.

## Acceptance criteria

- Creating, approving and running a project produces a complete, ordered event history.
- Tampering with a row makes `events verify` fail.

## Related

- Depends on: [021](021-single-office-database.md)
- Blocks: [025](025-lifecycle-state-machines.md), [052](052-authorization-and-audit.md), [054](054-event-stream.md), [062](062-cli-live-commands.md)
