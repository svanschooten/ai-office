# 045 · Message templates

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 4 · Teams & projects | P2 | Communication | S | Project goal: "worker templates with options for message templates" |

## Problem

Message bodies are free-form text written by each agent or hard-coded in TypeScript (planning instructions, "Start Execution", completion notices). Positions can't define how their reports or handoffs should look, and there is no shared structure that the CLI could show consistently.

## Goal

Markdown message templates, defined globally or per position, used for structured messages.

## Tasks

- [x] `messages:` block in position YAML: named Mustache markdown templates with declared fields (for example `status_report: { fields: [status, done, next, blockers, risks], template: | … }`).
- [x] Global defaults in `~/.ai-office/templates/messages/*.md` for system messages (planning kick-off, execution start, completion, escalation, budget warnings). Move the hard-coded strings there.
- [x] Tools that send structured messages (`report_status`, `escalate`, `task_submit`) take the fields as arguments, and the runtime renders the markdown. Messages store both the fields (`metadata.fields`) and the rendered markdown.
- [x] Validated and hot-reloaded by the [042](042-template-registry-and-hot-reload.md) registry.

## Acceptance criteria

- A PM status report always has the same sections, and its fields can be read from the API without parsing markdown.
- Changing the completion-notice template takes effect without a restart.

## Related

- Depends on: [023](023-unified-message-model-and-store.md), [042](042-template-registry-and-hot-reload.md)
- Related: [040](040-project-manager-role.md)
