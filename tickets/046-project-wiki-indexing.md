# 046 · Project wiki indexing

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 4 · Teams & projects | P1 | Knowledge / search | M | C4 (reproduced), embedding granularity |

## Problem

- The `SyncEngine` watcher never fires: chokidar 4 and later removed glob support, so `watch('<dir>/**/*.md')` matches nothing, and the `ignored: /(^|[/\\])\../` regex matches the `.ai-office` folder itself. A probe got 0 events. The index only updates when the daemon starts.
- Each markdown file is embedded as **one** vector. The embedding model only reads the first few hundred words, so the rest of a long file is never found, and results are coarse.
- One LanceDB plus one SQLite hash file per project.

## Goal

`search_wiki` finds the relevant section of any markdown file in the project, and the index stays up to date while agents work.

## Tasks

- [ ] Watch the `.ai-office` folder itself. Filter by `.md` extension and ignore dotfiles by **basename** inside the handler. Debounce.
- [ ] Split by heading (keeping the heading path as context), with a size cap and overlap. Embed each chunk. Re-embed only chunks whose hash changed.
- [ ] Store chunks and vectors in `doc_chunks` in `office.db` with a libSQL vector index ([021](021-single-office-database.md)).
- [ ] `search_wiki` returns the file, heading path, snippet and score. It can also include the project's `notes/` and documents produced by tasks.
- [ ] The embedding model runs off the main thread (worker thread) so indexing doesn't block the API.

## Acceptance criteria

- Writing a file under `.ai-office/` makes it searchable within 5 seconds (checked by a test).
- A query matching only the last section of a long document returns that section.

## Related

- Depends on: [021](021-single-office-database.md), [026](026-project-document-module.md)
- Related: [001](001-dependency-refresh.md), [035](035-context-and-history-management.md)
