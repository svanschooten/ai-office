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

- [ ] A migration runner based on `PRAGMA user_version`, with numbered migration files and tests that migrate from an empty database and from the current schema.
- [ ] Tables: `projects` (all fields), `teams`, `team_slots`, `workers` (config, pinned template version, status), `conversations` (per worker and thread), `messages` ([023](023-unified-message-model-and-store.md)), `events` ([022](022-event-log.md)), `tasks` ([041](041-task-board-and-completion.md)), `usage` ([032](032-usage-tracking-and-budgets.md)), `api_tokens` ([051](051-authentication.md)), `doc_chunks` with a libSQL `F32_BLOB` vector column ([046](046-project-wiki-indexing.md)).
- [ ] Repository classes per table. No SQL outside `src/store/`.
- [ ] A one-off import of existing per-worker databases (or document that pre-MVP data is dropped).
- [ ] Remove `WorkerDatabase`, `ProjectDatabase` and the LanceDB `VectorStore`, and the `@lancedb/lancedb` dependency.
- [ ] Optional `ai-office export --worker <name>` that writes a worker's history to markdown.

## Acceptance criteria

- A daemon restart keeps every project, team proposal, worker and queued message.
- `@lancedb/lancedb` is no longer a dependency.

## Related

- Depends on: [020](020-composition-root-and-config.md)
- Blocks: [022](022-event-log.md), [023](023-unified-message-model-and-store.md), [025](025-lifecycle-state-machines.md), [044](044-project-lifecycle-persistence.md), [046](046-project-wiki-indexing.md)
- Related: [001](001-dependency-refresh.md), [002](002-test-suite-stability.md), ADR-004 (to be superseded)
