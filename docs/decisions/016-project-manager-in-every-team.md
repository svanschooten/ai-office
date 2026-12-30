# ADR-016: Project Manager in Every Team

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-11-18

## Context

During execution nobody owns a team's work. Completion is inferred from TODO checkboxes in `project.md`, the CEO pokes idle workers on a timer, and worker requests sent to the CEO are not handled. The CEO also processes one message at a time for all projects, so it becomes a bottleneck as soon as several projects run in parallel.

## Decision

Every project team automatically includes at least one worker in the **Project Manager** role.

- **Dedicated role:** templates gain a `role: worker | project_manager` field. Only `project_manager` templates can fill a PM slot, and that role grants the PM tools: task board management, `report_status` (to the CEO), `escalate` (to the user inbox) and `request_staff`.
- **Default template:** `positions/project-manager.yaml`, separate from the existing `manager` position (whose display name should be changed to avoid confusion).
- **Always added by the system:** the team proposal always starts with the PM slot(s). The CEO's analysis may suggest more than one PM for large projects (default 1, minimum 1), never zero. A team without a PM fails validation.
- **Multiple PMs:** the first PM is the *lead* (single contact for the CEO, owns the overall plan). Additional PMs each own a *workstream* (a subset of tasks and workers) and report to the lead.
- **Overridable at approval:** before approving a team, the user can replace the template of any slot, including PM slots, with another built-in, user or project template, or a custom template file. Overrides are validated (exists, schema-valid, role matches the slot) and stored with the team.
- **The CEO never acts as PM.** If a PM fails or is terminated, the project pauses and the CEO proposes a replacement for approval.

Responsibilities:

| Actor | Responsibilities |
|-------|------------------|
| CEO | Intake and analysis, team proposals, project priorities and capacity budgets, cross-project concerns |
| Project Manager | Plan and task breakdown, task assignment, re-planning, in-scope worker questions, milestone/completion decisions, status reports to the CEO, escalations to the user |
| Worker | Claim and update tasks, ask their PM about scope, ask peers technical questions directly |

The user's inbox, not the CEO, is the single point of contact: PM escalations go directly to the inbox, labelled with the project, and the CEO receives a copy.

## Template Loading and Hot Reload

- Lookup order: built-in < user (`~/.ai-office/positions/`) < project (`<project>/.ai-office/positions/`). A template with the same `id` at a higher level overrides the lower one.
- Adding a template means adding one YAML file. `ai-office position validate <file>` checks it beforehand.
- The positions directories are watched (directory watch with an extension filter and debounce). Changed files are parsed and validated with Zod. Valid templates replace the previous version in the in-memory registry (versioned by content hash) and emit a `position.updated` event. Invalid ones keep the previous version and report the error to the log and the user inbox.
- Running workers keep the template version they were hired with. New hires use the latest version, and `ai-office worker reload <name>` moves a worker to it at its next turn.
- The same mechanism applies to `backends.yaml` and the limit settings. Managing them from a client is [ADR-027](027-settings-managed-from-clients.md).

## Rationale

- **Clear ownership:** one agent owns the plan and decides when work is done, replacing checkbox heuristics and timer-based poking.
- **Scales with projects:** projects progress in parallel. The CEO receives one digest per project instead of every worker's messages.
- **Smaller contexts:** each PM only needs its own project in context, and the CEO only needs the portfolio view.
- **Simplicity:** a single team shape everywhere. There is no "CEO acts as PM for small teams" branch in prompts, routing, the UI or the office visualisation.

## Consequences

**Positive:**
- Completion and progress tracking get a clear owner.
- Fewer messages between workers and with the CEO.
- Maps directly to the office visualisation: a PM at the whiteboard on each project floor.

**Negative:**
- One extra agent per project, which is wasteful for very small projects. Mitigated by event-driven turns (the PM only runs when messages arrive), code-driven board mechanics, and a cheaper model through a template override.
- One more step for scope questions. Technical questions still go directly between workers.
