# 021 · Single office database with migrations

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 2 · Foundation | P0 | Architecture / data | L | O4, storage consolidation |

## Problem

- There are four kinds of store: `office.db`, one SQLite file per worker, one SQLite file per project (file hashes), and one LanceDB per project (vectors).
- Cross-worker queries, which the CLI and API need for boards and status, would have to open every worker file.
- Migrations are ad hoc (a `tasks → projects` rename in `initializeSchema`).
- `upsertProject` doesn't save `teamId`, `details`, `questions` or `createdAt`. On load, `createdAt` is set from `updatedAt`.
- Team proposals and analyses live only in memory (`Office.pendingTeams`, `pendingAnalyses`) and are lost on restart.
- LanceDB brings the `sharp` vulnerability path and causes the flaky test ([002](002-test-suite-stability.md)).

## Goal

One `office.db` (libSQL, WAL mode) holds all state, with versioned migrations. The markdown in each project's `.ai-office/` folder stays as the readable, portable layer.

## Tasks

- [x] A migration runner based on `PRAGMA user_version`, with numbered migration files and tests that migrate from an empty database and from the current schema.
- [x] Tables: `projects` (all fields), `teams`, `team_slots`, `workers` (config, pinned template version, status), `conversations` (per worker and thread), `messages` ([023](023-unified-message-model-and-store.md)), `events` ([022](022-event-log.md)), `tasks` ([041](041-task-board-and-completion.md)), `usage` ([032](032-usage-tracking-and-budgets.md)), `api_tokens` ([051](051-authentication.md)), `doc_chunks` with a libSQL `F32_BLOB` vector column ([046](046-project-wiki-indexing.md)).
- [x] Repository classes per table. No SQL outside `src/store/`.
- [x] A one-off import of existing per-worker databases (or document that pre-MVP data is dropped).
- [x] Remove `WorkerDatabase`, `ProjectDatabase` and the LanceDB `VectorStore`, and the `@lancedb/lancedb` dependency.
- [x] Optional `ai-office export --worker <name>` that writes a worker's history to markdown.

Notes:

- Migration 001 creates the tables in use today: `projects`, `teams`, `team_slots`, `workers`, `conversations`, `agent_queue`, `inbox`, `questions`, `doc_files` and `doc_chunks` (dimension-free `F32_BLOB`, filtered by a `dims` column so the embedding model can change). `events`, `messages`, `tasks`, `usage` and `api_tokens` arrive as migrations in their own tickets (022, 023, 041, 032, 051). `agent_queue`, `inbox` and `questions` are interim tables that 023 replaces with `messages`.
- The legacy import runs once, when `office.db` is created and `ceo.db` or `<data>/workers/` exists. It runs in the transaction that creates `office.db`, so a failed import leaves no database behind and the next start retries it. An unreadable worker is skipped; a broken `ceo.db` stops the start with a message. Old LanceDB vectors and project file hashes are not imported; the sync engine re-indexes on start.
- The export is `ai-office worker export <name> [--output <file>]`, next to the other worker commands, on `GET /workers/:id/history`. It finds terminated workers too and writes one section per thread.
- ADR-017 in DESIGN.md supersedes ADR-004.

## Acceptance criteria

- A daemon restart keeps every project, team proposal, worker and queued message.
- `@lancedb/lancedb` is no longer a dependency.

## Related

- Depends on: [020](020-composition-root-and-config.md)
- Blocks: [022](022-event-log.md), [023](023-unified-message-model-and-store.md), [025](025-lifecycle-state-machines.md), [044](044-project-lifecycle-persistence.md), [046](046-project-wiki-indexing.md)
- Related: [001](001-dependency-refresh.md), [002](002-test-suite-stability.md), ADR-004 (to be superseded)
