# 073 · MVP acceptance and release

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 7 · MVP readiness | P0 | Release | S | — |

## Goal

Confirm that the MVP definition in `tickets/README.md` is met, then release it.

## Checklist

- [ ] **Secure interfaces:** HTTPS REST, SSE and WebSocket with tokens and scopes. Loopback by default, and remote mode only with TLS ([050](050-api-v1-contract.md)–[054](054-event-stream.md)).
- [ ] **CLI:** every MVP command from [061](061-cli-command-structure.md) works locally and against a remote context, with `--json`.
- [ ] **Safe worker cycles:** isolated execution, enforced tool allowlists and sandbox paths ([010](010-sandbox-path-guard.md)–[013](013-web-tools-ssrf-guard.md)).
- [ ] **Managed worker cycles:** scheduler, backend limits, budgets, interrupts, graceful shutdown and crash recovery ([030](030-turn-runner-and-message-leasing.md)–[036](036-llm-error-handling.md), [044](044-project-lifecycle-persistence.md)).
- [ ] **Controlled worker cycles:** team and plan approvals with overrides, pause/resume/terminate within one step, an audited event log ([043](043-team-approval-overrides.md), [033](033-interrupts-and-control-messages.md), [052](052-authorization-and-audit.md)).
- [ ] **Worker communication:** async ask/notify/respond, a PM in every team, task board, escalations to the inbox ([034](034-async-worker-communication.md), [040](040-project-manager-role.md), [041](041-task-board-and-completion.md)).
- [ ] e2e and security suites pass ([070](070-e2e-tests-with-fake-backend.md), [071](071-security-test-suite.md)). `npm audit` is clean at high severity.
- [ ] A manual smoke test with a real local model (Ollama) and one API backend: a small project runs to completion within budget.
- [ ] Docs updated ([072](072-documentation-refresh.md)). Version `0.2.0`, changelog, npm publish via the release workflow.

## Related

- Depends on: every P0 ticket
