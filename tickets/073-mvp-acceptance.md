# 073 · MVP acceptance

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 7 · MVP readiness | P0 | Acceptance | S | — |

## Goal

Confirm that the MVP definition in `tickets/README.md` is met. A release (npm publish) is not part of the MVP: this is a personal project, without releases for now.

## Checklist

- [x] **Secure interfaces:** HTTPS REST, SSE and WebSocket with tokens and scopes. Loopback by default, and remote mode only with TLS ([050](050-api-v1-contract.md)–[054](054-event-stream.md)).
- [x] **CLI:** every MVP command from [061](061-cli-command-structure.md) works locally and against a remote context, with `--json`.
- [x] **Safe worker cycles:** isolated execution, enforced tool allowlists and sandbox paths ([010](010-sandbox-path-guard.md)–[013](013-web-tools-ssrf-guard.md)).
- [x] **Managed worker cycles:** scheduler, backend limits, budgets, interrupts, graceful shutdown and crash recovery ([030](030-turn-runner-and-message-leasing.md)–[036](036-llm-error-handling.md), [044](044-project-lifecycle-persistence.md)).
- [x] **Controlled worker cycles:** team and plan approvals with overrides, pause/resume/terminate within one step, an audited event log ([043](043-team-approval-overrides.md), [033](033-interrupts-and-control-messages.md), [052](052-authorization-and-audit.md)).
- [x] **Worker communication:** async ask/notify/respond, a PM in every team, task board, escalations to the inbox ([034](034-async-worker-communication.md), [040](040-project-manager-role.md), [041](041-task-board-and-completion.md)).
- [x] e2e and security suites pass ([070](070-e2e-tests-with-fake-backend.md), [071](071-security-test-suite.md)). `npm audit` is clean at high severity.
- [x] A manual smoke test with real models: a small project runs to completion within budget.
- [x] Docs updated ([072](072-documentation-refresh.md)). Version `0.2.0` and a changelog.

## Verification

Checked on 2026-11-27, on Linux with Docker.

| Item | Shown by |
|---|---|
| Secure interfaces | `tests/api/`, `tests/security/api.test.ts`; HTTPS, SSE and WebSocket with a token in `tests/e2e/remote.e2e.ts` |
| CLI | `tests/e2e/remote.e2e.ts` runs every command against a remote context with `--json`, and fails when a command is not among them (`tls fingerprint`, `service install` and the daemon's start run on its own machine) |
| Safe worker cycles | `tests/runtime/execution/`, `tests/tools/`, `tests/e2e/security.e2e.ts` |
| Managed worker cycles | `tests/runtime/`, `tests/e2e/budget.e2e.ts`, `tests/e2e/control.e2e.ts` |
| Controlled worker cycles | `tests/agents/ceo/`, `tests/api/authorization.test.ts`, `tests/e2e/control.e2e.ts` |
| Worker communication | `tests/runtime/task-board.test.ts`, `tests/e2e/questions.e2e.ts`, escalations in `tests/e2e/remote.e2e.ts` |
| Suites and audit | All pass; `npm audit` reports nothing |
| Package | `npm pack`, installed into an empty prefix: start, doctor, position list and stop work |
| Smoke test | Run by hand ([testing](../docs/testing.md#smoke-test)) with Qwen 4B and 9B models in LM Studio, and with a cheap 9B cloud model |

## Related

- Depends on: every P0 ticket
