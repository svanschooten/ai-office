# 041 · Task board and completion detection

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 4 · Teams & projects | P0 | Orchestration | M | O1, O2 |

## Problem

- Project completion is inferred by parsing `- [ ]` and `- [x]` lines in the TODO section of `project.md`. The check only runs when a worker reply carries `metadata.projectId`, which replies never do, so it never runs (O1).
- `approveProjectPlan` already ticks `[x] Execute project`, so if the check did run, the default TODO list would count as complete straight after approval.
- Stalled projects are handled by nudging the first idle worker every minute, forever (O2).

## Goal

Tasks live in the database. The PM manages them, workers update them, and completion is a decision made on structured state.

## Tasks

- [ ] A `tasks` table: `id, project_id, workstream, title, description_md, owner_worker_id, status (todo|ready|in_progress|blocked|review|done|cancelled), depends_on[], definition_of_done, created_by, timestamps`.
- [ ] PM tools: `task_create`, `task_assign`, `task_update`, `task_list`. Worker tools: `task_list_mine`, `task_start`, `task_block(reason)`, `task_submit(summary)`.
- [ ] Assigning a task creates a `task` lane message for its owner ([030](030-turn-runner-and-message-leasing.md)). Dependencies decide when a task becomes `ready`.
- [ ] Mechanical work done in code, not by the LLM: making tasks ready when their dependencies are done, notifying the PM about blocked or submitted tasks, and stall detection (no progress for X minutes → one message to the PM, then escalation to the user; never a loop).
- [ ] Completion: the lead PM calls `project_complete(summary)`. The system checks that every task is done or cancelled, then moves the project to `completed` and notifies the user.
- [ ] `project.md` shows the board (rendered by [026](026-project-document-module.md)). It is no longer parsed for checkboxes.
- [ ] Remove `checkProjectProgress`, `checkProjectCompletion` and the checkbox editing in `approveProjectPlan` and `approveTeam`.

## Acceptance criteria

- The CLI `board show` and `GET /api/v1/projects/:id/tasks` show the same data.
- A stalled project produces at most one PM ping and one user escalation per stall.

## Related

- Depends on: [040](040-project-manager-role.md), [026](026-project-document-module.md), [030](030-turn-runner-and-message-leasing.md)
- Related: [062](062-cli-live-commands.md)
