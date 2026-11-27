# 062 · CLI live commands

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 6 · CLI | P1 | CLI | M | No live view, no direct worker interaction |

## Goal

Watch and talk to the office from the terminal. This is the MVP stand-in for the UI.

## Tasks

- [x] `office watch [--project] [--types]`: a live, colour-coded event feed from the event stream ([054](054-event-stream.md)) that resumes after a reconnect.
- [x] `office logs [-f]`: daemon logs (structured logs from [063](063-daemon-lifecycle.md)).
- [x] `worker chat <name>`: an interactive session that sends `interact` messages to the worker and streams its replies and state changes. `/quit` to leave, `/task` to show its current task.
- [x] `board show [project] [--watch]`: the task board grouped by status, with each worker's state, current task and queue depth, refreshed live with `--watch`.
- [x] `inbox --watch`: new questions and escalations as they arrive.
- [x] Plain output when not attached to a TTY or with `--json` (one JSON event per line).

## Acceptance criteria

- `worker chat` round-trips a question and answer with the fake backend in an e2e test.
- `office watch --json | jq` works in scripts.

## Related

- Depends on: [054](054-event-stream.md), [060](060-cli-foundation.md), [041](041-task-board-and-completion.md)
