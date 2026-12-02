# 026 · Project document module

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 2 · Foundation | P1 | Data / markdown | M | O6 |

## Problem

- The CEO, `ProjectManager`, every worker (through `manage_project_doc`) and the user all read, regex-replace and rewrite `.ai-office/project.md` with no locking. One agent's `update_plan` can erase another's TODO edits.
- The status-line regex is copied 4 times. The section regexes depend on the exact order of headings.
- The CLI finds the project ID with a regex on `ID:` in the markdown, which breaks when the user edits the file.
- Synchronous `fs` calls in async request paths.

## Goal

Markdown stays the readable, editable interface, written safely by one module.

## Tasks

- [x] A `ProjectDocument` module that parses `project.md` into sections by heading (tolerating user edits and reordering) and renders it back from a template.
- [x] Writes go through a per-project async mutex: read → modify → write to a temp file → rename (atomic).
- [x] Sections the system generates (status, team, task board view) are rendered from the database. Sections humans and agents write (description, answers, notes) are kept as written.
- [x] Optional: one append-only file per worker at `.ai-office/notes/<worker>.md` for working notes, which avoids most contention.
- [x] Add `.ai-office/project.json` (`{ id, name, created }`) for machine lookup. The CLI walks up from the current folder to find it ([060](060-cli-foundation.md)).
- [x] Use `fs/promises` throughout.

Notes:

- The notes file is written by `write_note` (an opt-in tool), one file per worker id. Only it writes there: `write_file` refuses `.ai-office/notes/`, the sandbox mounts it read-only, and `write_note` appends through the fs guard. Anyone can read the notes, and wiki search indexes them.

## Acceptance criteria

- Two concurrent section updates both survive (checked by a test).
- Editing headings in a different order doesn't break parsing.

## Related

- Depends on: [021](021-single-office-database.md)
- Blocks: [041](041-task-board-and-completion.md), [046](046-project-wiki-indexing.md), [060](060-cli-foundation.md)
