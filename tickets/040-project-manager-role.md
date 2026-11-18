# 040 · Project manager role

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 4 · Teams & projects | P0 | Orchestration | M | ADR-016, O1–O3 |

## Problem

Nobody owns a team's work during execution. Completion is guessed from TODO checkboxes, the CEO nudges idle workers on a timer, and the CEO processes every project through one queue. See ADR-016 in `DESIGN.md`.

## Goal

Every project team automatically has at least one project manager, as decided in ADR-016.

## Tasks

- [ ] Add `role: worker | project_manager` to `PositionSchema` (default `worker`) and the generated JSON schema. Set `role: project_manager` in `positions/project-manager.yaml` and remove its TODO comment.
- [ ] The team proposal always starts with `project_managers` PM slots (from the analysis, minimum 1, default 1), filled with the `project-manager` template. Validation rejects a team with no PM, or with a non-PM template in a PM slot.
- [ ] The CEO analysis schema gets a `project_managers` field with guidance: 1 for most projects, more for large ones with independent workstreams.
- [ ] The first PM is the **lead** (`lead: true` variable). Other PMs own a **workstream**: a named group of tasks and workers, stored on the team.
- [ ] PM-only tools (granted by role, see [011](011-enforce-position-tool-allowlist.md)): task board management ([041](041-task-board-and-completion.md)), `report_status` (to the CEO, using a message template from [045](045-message-templates.md)), `escalate` (to the user inbox, labelled with the project, CEO copied), and `request_staff` (to the CEO, which proposes it to the user).
- [ ] Routing:
  - the planning and execution kick-off goes to the lead PM, not to every worker
  - workers' scope questions go to their PM (`pm:<project>` address)
  - the CEO receives PM reports and never acts as PM
- [ ] If a PM fails or is terminated, the project pauses and the CEO proposes a replacement for approval.

## Acceptance criteria

- Every approved team has at least one PM (checked by a test against generated proposals).
- An end-to-end run with the fake backend goes analyse → approve → PM plans → workers execute → PM declares complete, without the CEO's timer.

## Related

- Depends on: [011](011-enforce-position-tool-allowlist.md), [025](025-lifecycle-state-machines.md), [034](034-async-worker-communication.md)
- Blocks: [041](041-task-board-and-completion.md), [043](043-team-approval-overrides.md)
- Related: [042](042-template-registry-and-hot-reload.md), [045](045-message-templates.md), ADR-016
