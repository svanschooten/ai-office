# 073 · MVP acceptance and release

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 7 · MVP readiness | P0 | Release | S | — |

## Goal

Confirm that the MVP definition in `tickets/README.md` is met, then release it.

## Checklist

- [x] **Secure interfaces:** HTTPS REST, SSE and WebSocket with tokens and scopes. Loopback by default, and remote mode only with TLS ([050](050-api-v1-contract.md)–[054](054-event-stream.md)).
- [x] **CLI:** every MVP command from [061](061-cli-command-structure.md) works locally and against a remote context, with `--json`.
- [x] **Safe worker cycles:** isolated execution, enforced tool allowlists and sandbox paths ([010](010-sandbox-path-guard.md)–[013](013-web-tools-ssrf-guard.md)).
- [x] **Managed worker cycles:** scheduler, backend limits, budgets, interrupts, graceful shutdown and crash recovery ([030](030-turn-runner-and-message-leasing.md)–[036](036-llm-error-handling.md), [044](044-project-lifecycle-persistence.md)).
- [x] **Controlled worker cycles:** team and plan approvals with overrides, pause/resume/terminate within one step, an audited event log ([043](043-team-approval-overrides.md), [033](033-interrupts-and-control-messages.md), [052](052-authorization-and-audit.md)).
- [x] **Worker communication:** async ask/notify/respond, a PM in every team, task board, escalations to the inbox ([034](034-async-worker-communication.md), [040](040-project-manager-role.md), [041](041-task-board-and-completion.md)).
- [x] e2e and security suites pass ([070](070-e2e-tests-with-fake-backend.md), [071](071-security-test-suite.md)). `npm audit` is clean at high severity.
- [ ] A manual smoke test with a real local model (Ollama) and one API backend: a small project runs to completion within budget.
- [ ] Docs updated ([072](072-documentation-refresh.md)). Version `0.2.0`, changelog, npm publish via the release workflow. Version, changelog and docs are done; see Still to do.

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

## Still to do

- [ ] Smoke test with Ollama and with one API backend (see [testing](../docs/testing.md#smoke-test)).
- [ ] Add a `LICENSE` file: `package.json` says MIT and lists the file, which doesn't exist.
- [ ] Date the 0.2.0 entry of `CHANGELOG.md`, make sure the repository has the `NPM_TOKEN` secret, and create the GitHub release `v0.2.0`, which publishes to npm.

## Related

- Depends on: every P0 ticket
