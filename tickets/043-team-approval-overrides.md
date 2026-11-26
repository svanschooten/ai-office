# 043 · Team approval with template overrides

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 4 · Teams & projects | P1 | Orchestration / UX | M | ADR-016 (overrides), CLI approve guessing IDs |

## Problem

- Team approval is all or nothing. The only alternative is `PATCH /projects/:id/team`, which copies the raw body onto the in-memory proposal with `Object.assign`.
- The CLI `approve` guesses whether an ID is a team or a project, and catches **every** error by approving `team-<id>`.

## Goal

You can review a team proposal, adjust slots (including PM templates), set a budget and then approve, through the CLI and the API.

## Tasks

- [x] A saved team proposal: slots with `{ slot_id, role, template_id, template_version, variables, backend, model, reason }`, plus `project_managers` and an optional budget.
- [x] `PATCH /api/v1/projects/:id/team-proposal` with a Zod-validated set of operations: `set_template`, `set_variables`, `set_model`, `add_slot`, `remove_slot` (never the last PM slot), `set_pm_count`, `set_budget`. The template must exist, be valid and have a role that matches the slot.
- [x] `POST /api/v1/projects/:id/team-proposal/approve` and `/reject` (with a reason, which is sent back to the CEO for a new proposal).
- [x] Templates can come from the built-in, user or project level, or as an inline custom template that is validated and saved to the project's `.ai-office/positions/`.
- [x] CLI: `ai-office approve team [--pm-template <id>] [--set <slot>=<template>] [--pm-count N] [--budget <amount>] [--yes]`. It shows the proposal and the changes, then asks for confirmation.
- [x] Every override is recorded as an event.

## Acceptance criteria

- `approve team --pm-template pm-lean` hires a PM from that template.
- Trying to remove the last PM slot returns 422 with a clear message.

## Related

- Depends on: [040](040-project-manager-role.md), [042](042-template-registry-and-hot-reload.md), [044](044-project-lifecycle-persistence.md)
- Related: [032](032-usage-tracking-and-budgets.md), [061](061-cli-command-structure.md)
