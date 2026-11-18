# 070 · End-to-end tests with a fake model backend

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 7 · MVP readiness | P0 | Testing | M | Worker loop at 42% coverage, lifecycle bugs not caught |

## Problem

The tests mock Mastra and the LLM, so the integration points where the worst bugs live (O1–O5, C3) are never exercised. `test_full.sh` needs a real model and `sleep` calls.

## Goal

The whole office runs deterministically in CI with a scripted model backend.

## Tasks

- [ ] `fake` backend type: a scripted provider that maps (agent, turn number, or a prompt matcher) to responses and tool calls, records every call, and can simulate latency, 429, 5xx and invalid output.
- [ ] Scenario files (YAML) for: the happy path (create → analyse → approve team → PM plans → approve plan → tasks → complete), a question to the user and its answer, a worker asking a peer, budget exhaustion, a crash and resume, pause and terminate mid-turn, and a hot-reloaded template.
- [ ] Run against a real daemon process with a temp `AI_OFFICE_HOME`, driven through the CLI with `--json` and the API.
- [ ] Coverage target: `runtime/` and `agents/` at 80% lines or more.
- [ ] Replace `test_full.sh` with `npm run test:e2e`, and keep a manual smoke test against a real model as `npm run test:smoke`.

## Acceptance criteria

- `npm run test:e2e` passes in CI in under 2 minutes without network access.
- Each scenario asserts on the event log, not on log text.

## Related

- Depends on: [040](040-project-manager-role.md), [041](041-task-board-and-completion.md), [060](060-cli-foundation.md)
- Related: [002](002-test-suite-stability.md), [071](071-security-test-suite.md)
