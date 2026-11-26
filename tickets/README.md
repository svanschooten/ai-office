# AI.Office MVP tickets

This folder holds the work plan from the November 2026 codebase audit and architecture review. It covers everything needed to take AI.Office from its current prototype to a secure, full-featured **MVP without a UI**.

Each ticket is one markdown file: `tickets/<number>-<name>.md`. The number encodes the wave (`0xx`: the tens digit is the wave). Tickets link to the tickets they depend on, block or relate to.

## MVP definition

The MVP is done when [073 · MVP acceptance](073-mvp-acceptance.md) is checked off:

- **Secure interfaces.** A versioned REST API over HTTPS, a live event stream over SSE and WebSocket, and token authentication with scopes. Loopback only by default; remote access only with TLS.
- **Full-featured CLI.** Every management and usage task works from the CLI, against a local or a remote daemon, with `--json` output for scripts.
- **Safe worker cycles.** Code and commands run in an isolated sandbox. File access is restricted to the project. Workers only get the tools their template allows.
- **Managed worker cycles.** A central scheduler enforces per-backend concurrency and rate limits, project budgets and worker limits. Restarts and crashes lose nothing.
- **Controlled worker cycles.** Approvals for teams and plans, pause, resume and terminate that take effect within one step, and an audited event log.
- **Working communication.** Workers message each other asynchronously through a durable message store. Every team has a project manager (ADR-016). Escalations reach the user's inbox.

**Out of scope for the MVP:** any UI (web app, Flet, game engine, the office visualization), multi-user support, plugins and MCP. The API and event stream are designed so these can be built on top without changes ([050](050-api-v1-contract.md), [051](051-authentication.md), [054](054-event-stream.md)).

## Conventions

| Field | Values |
|---|---|
| Priority | **P0** MVP blocker · **P1** needed for a good MVP · **P2** can slip past the MVP |
| Size | **S** ≤ 2 days · **M** ≤ 1 week · **L** > 1 week |
| Findings | IDs from the audit (see [Findings index](#findings-index)) |

Every ticket has the same sections: Problem, Goal, Tasks (a checklist), Acceptance criteria and Related. Tick the ticket's own task checklist as the work progresses.

The checkboxes in [Waves](#waves) below track which tickets have been picked up. A checked box means the ticket is claimed. Its draft or merged PR shows whether it is still in progress or done.

## Workflow

How to pick up and finish a ticket:

1. **Create a branch** named after the ticket file, without the `.md` extension:

   ```bash
   git switch master && git pull
   git switch -c feature/<ticket number>-<ticket name>   # e.g. feature/010-sandbox-path-guard
   ```

2. **Claim the ticket.** Check its box in this README (`- [ ]` → `- [x]`), then commit, push and open a **draft** PR:

   ```bash
   git commit -am "docs(tickets): start 010-sandbox-path-guard"
   git push -u origin feature/010-sandbox-path-guard
   gh pr create --draft --title "010 · Sandbox path guard for file tools" --body "Implements tickets/010-sandbox-path-guard.md"
   ```

   The checked box on the branch, together with the open draft PR, tells others the ticket is taken.

3. **Do the work** in small, organised commits, one logical change each (for example: tests for the bug, the fix, docs). Tick the ticket's task checklist in the same commits as the work it describes.

4. **Mark the PR ready** once CI has passed, every acceptance criterion is met and the ticket's checklist is complete:

   ```bash
   gh pr ready
   ```

Before claiming a ticket, check that the tickets under **Depends on** are merged, or that their work is far enough along that yours won't block on them.

## Waves

Waves are ordered by dependency and risk. Within a wave, tickets can mostly be worked on in parallel. Waves 5 and 6 can start once their dependencies from waves 2–4 are done (see the work order).

### Wave 0 · Baseline

Establish a clean, reproducible starting point.

- [x] 001 · [Dependency refresh and vulnerability fixes](001-dependency-refresh.md) · P0 · S
- [x] 002 · [Test suite stability](002-test-suite-stability.md) · P0 · S
- [x] 003 · [Lint hardening and dead-code removal](003-lint-and-dead-code.md) · P1 · M

### Wave 1 · Security

Close the critical holes before building more on top. Several were reproduced against the current code.

- [x] 010 · [Sandbox path guard for file tools](010-sandbox-path-guard.md) · P0 · S
- [x] 011 · [Enforce position tool allowlists](011-enforce-position-tool-allowlist.md) · P0 · S
- [x] 012 · [Isolated execution runner](012-isolated-execution-runner.md) · P0 · L
- [x] 013 · [SSRF guard for web tools](013-web-tools-ssrf-guard.md) · P1 · S
- [x] 014 · [Secrets handling](014-secrets-handling.md) · P0 · S
- [x] 015 · [Network lockdown](015-network-lockdown.md) · P0 · S

### Wave 2 · Foundation

Restructure the core so the runtime and API are built once, on solid ground.

- [x] 020 · [Composition root and typed configuration](020-composition-root-and-config.md) · P0 · M
- [x] 021 · [Single office database with migrations](021-single-office-database.md) · P0 · L
- [x] 022 · [Event log as the system backbone](022-event-log.md) · P0 · M
- [x] 023 · [Unified message model and store](023-unified-message-model-and-store.md) · P0 · M
- [x] 024 · [Backend service consolidation](024-backend-service.md) · P1 · M
- [x] 025 · [Explicit lifecycle state machines](025-lifecycle-state-machines.md) · P0 · M
- [x] 026 · [Project document module](026-project-document-module.md) · P1 · M

### Wave 3 · Worker cycles

The turn-based runtime: safe, managed and controlled worker cycles.

- [x] 030 · [Turn runner and message leasing](030-turn-runner-and-message-leasing.md) · P0 · L
- [x] 031 · [Scheduler and backend limiter](031-scheduler-and-backend-limiter.md) · P0 · L
- [x] 032 · [Usage tracking and budgets](032-usage-tracking-and-budgets.md) · P0 · M
- [x] 033 · [Interrupts and control messages](033-interrupts-and-control-messages.md) · P1 · M
- [x] 034 · [Asynchronous worker communication](034-async-worker-communication.md) · P0 · M
- [x] 035 · [Context and history management](035-context-and-history-management.md) · P1 · M
- [x] 036 · [LLM error handling and retries](036-llm-error-handling.md) · P1 · S

### Wave 4 · Teams and projects

Project managers, the task board, templates and a reliable project lifecycle.

- [x] 040 · [Project manager role](040-project-manager-role.md) · P0 · M
- [x] 041 · [Task board and completion detection](041-task-board-and-completion.md) · P0 · M
- [x] 042 · [Template registry and hot reload](042-template-registry-and-hot-reload.md) · P1 · M
- [x] 043 · [Team approval with template overrides](043-team-approval-overrides.md) · P1 · M
- [x] 044 · [Project lifecycle persistence and recovery](044-project-lifecycle-persistence.md) · P0 · M
- [ ] 045 · [Message templates](045-message-templates.md) · P2 · S
- [ ] 046 · [Project wiki indexing](046-project-wiki-indexing.md) · P1 · M

### Wave 5 · API

A secure, versioned API that any frontend can use: HTTPS, SSE and WebSocket.

- [ ] 050 · [API v1 contract](050-api-v1-contract.md) · P0 · L
- [ ] 051 · [Authentication: tokens, sessions and stream tickets](051-authentication.md) · P0 · M
- [ ] 052 · [Authorization scopes and audit](052-authorization-and-audit.md) · P0 · S
- [ ] 053 · [HTTPS and remote mode](053-https-and-remote-mode.md) · P0 · M
- [ ] 054 · [Event stream (SSE and WebSocket)](054-event-stream.md) · P0 · M

### Wave 6 · CLI

A complete CLI on the generated API client, working locally and remotely.

- [ ] 060 · [CLI foundation](060-cli-foundation.md) · P0 · M
- [ ] 061 · [CLI command structure](061-cli-command-structure.md) · P0 · M
- [ ] 062 · [CLI live commands](062-cli-live-commands.md) · P1 · M
- [ ] 063 · [Daemon lifecycle and operations](063-daemon-lifecycle.md) · P1 · M

### Wave 7 · MVP readiness

Prove it works, prove it's safe, document it, ship it.

- [ ] 070 · [End-to-end tests with a fake model backend](070-e2e-tests-with-fake-backend.md) · P0 · M
- [ ] 071 · [Security test suite](071-security-test-suite.md) · P0 · M
- [ ] 072 · [Documentation refresh](072-documentation-refresh.md) · P1 · M
- [ ] 073 · [MVP acceptance and release](073-mvp-acceptance.md) · P0 · S

## Work order

The recommended sequence. Items on the same line can run in parallel.

1. **Baseline:** [001](001-dependency-refresh.md) → [002](002-test-suite-stability.md), [003](003-lint-and-dead-code.md)
2. **Quick security wins:** [015](015-network-lockdown.md), [014](014-secrets-handling.md), [010](010-sandbox-path-guard.md), [011](011-enforce-position-tool-allowlist.md), [013](013-web-tools-ssrf-guard.md)
3. **Execution isolation:** [012](012-isolated-execution-runner.md). This is large and can run alongside steps 4–6. Until it's done, keep execution tools disabled for all positions.
4. **Foundation:** [020](020-composition-root-and-config.md) → [021](021-single-office-database.md) → [022](022-event-log.md), [023](023-unified-message-model-and-store.md), [025](025-lifecycle-state-machines.md), [024](024-backend-service.md), [026](026-project-document-module.md)
5. **Runtime:** [030](030-turn-runner-and-message-leasing.md) → [031](031-scheduler-and-backend-limiter.md), [034](034-async-worker-communication.md) → [032](032-usage-tracking-and-budgets.md), [033](033-interrupts-and-control-messages.md), [035](035-context-and-history-management.md), [036](036-llm-error-handling.md)
6. **Teams and projects:** [040](040-project-manager-role.md), [042](042-template-registry-and-hot-reload.md), [044](044-project-lifecycle-persistence.md) → [041](041-task-board-and-completion.md), [043](043-team-approval-overrides.md), [046](046-project-wiki-indexing.md), [045](045-message-templates.md)
7. **API:** [050](050-api-v1-contract.md) → [051](051-authentication.md) → [052](052-authorization-and-audit.md), [053](053-https-and-remote-mode.md), [054](054-event-stream.md). [050](050-api-v1-contract.md) can start as soon as [025](025-lifecycle-state-machines.md) is done.
8. **CLI:** [060](060-cli-foundation.md) → [061](061-cli-command-structure.md), [062](062-cli-live-commands.md), [063](063-daemon-lifecycle.md)
9. **Release:** [070](070-e2e-tests-with-fake-backend.md), [071](071-security-test-suite.md) (start these early and grow them with each wave) → [072](072-documentation-refresh.md) → [073](073-mvp-acceptance.md)

The critical path is 001 → 020 → 021 → 023 → 030 → 031 → 040 → 041 → 070 → 073.

```mermaid
flowchart LR
  subgraph W0[Wave 0 - Baseline]
    T001[001 deps] --> T002[002 tests]
    T001 --> T003[003 lint]
  end
  subgraph W1[Wave 1 - Security]
    T015[015 network]
    T014[014 secrets]
    T010[010 path guard] --> T012[012 exec runner]
    T011[011 tool allowlist] --> T012
    T013[013 SSRF]
  end
  subgraph W2[Wave 2 - Foundation]
    T020[020 composition] --> T021[021 office.db]
    T021 --> T022[022 events]
    T021 --> T023[023 messages]
    T021 --> T025[025 lifecycle]
    T020 --> T024[024 backends]
    T021 --> T026[026 project doc]
  end
  subgraph W3[Wave 3 - Worker cycles]
    T030[030 turn runner] --> T031[031 scheduler]
    T030 --> T034[034 async comms]
    T031 --> T032[032 budgets]
    T031 --> T033[033 interrupts]
    T030 --> T035[035 context]
    T031 --> T036[036 LLM errors]
  end
  subgraph W4[Wave 4 - Teams and projects]
    T040[040 PM role] --> T041[041 task board]
    T042[042 templates] --> T043[043 approval overrides]
    T040 --> T043
    T044[044 persistence]
    T045[045 msg templates]
    T046[046 wiki index]
  end
  subgraph W5[Wave 5 - API]
    T050[050 API v1] --> T051[051 authn]
    T051 --> T052[052 authz]
    T051 --> T053[053 HTTPS]
    T051 --> T054[054 stream]
  end
  subgraph W6[Wave 6 - CLI]
    T060[060 CLI base] --> T061[061 commands]
    T060 --> T062[062 live]
    T060 --> T063[063 ops]
  end
  subgraph W7[Wave 7 - MVP]
    T070[070 e2e] --> T073[073 release]
    T071[071 security tests] --> T073
    T072[072 docs] --> T073
  end
  T003 --> T020
  T023 --> T030
  T025 --> T031
  T024 --> T031
  T034 --> T040
  T011 --> T040
  T026 --> T041
  T022 --> T054
  T025 --> T050
  T015 --> T051
  T050 --> T060
  T054 --> T062
  T041 --> T070
```

## Findings index

Findings from the audit, and the tickets that resolve them.

| ID | Finding | Severity | Tickets |
|---|---|---|---|
| C1 | `execute_code` (`node:vm`) gives access to the host process (reproduced) | Critical | [012](012-isolated-execution-runner.md), [071](071-security-test-suite.md) |
| C2 | File tools' `startsWith` check lets workers read sibling folders and follow symlinks (reproduced) | Critical | [010](010-sandbox-path-guard.md) |
| C3 | Priority queue removes the wrong message when a higher-priority one arrives mid-turn (reproduced) | Critical | [030](030-turn-runner-and-message-leasing.md), [023](023-unified-message-model-and-store.md) |
| C4 | Project file watcher never fires (chokidar glob and dotfile regex) (reproduced) | High | [046](046-project-wiki-indexing.md) |
| S1 | Position tool allowlists ignored; every worker gets every tool | Critical | [011](011-enforce-position-tool-allowlist.md) |
| S2 | Command allowlist bypassable (`node -e`, `npm run`, `git -c`) | Critical | [012](012-isolated-execution-runner.md), [011](011-enforce-position-tool-allowlist.md) |
| S3 | API on all interfaces, no auth, API keys in responses, raw body copied onto objects | Critical | [015](015-network-lockdown.md), [014](014-secrets-handling.md), [050](050-api-v1-contract.md)–[053](053-https-and-remote-mode.md) |
| S4 | `web_browse` can reach localhost, LAN and metadata IPs (SSRF) | Medium | [013](013-web-tools-ssrf-guard.md) |
| O1 | Project completion never detected; plan approval pre-ticks the last TODO | Critical | [041](041-task-board-and-completion.md), [040](040-project-manager-role.md) |
| O2 | CEO nudges idle workers every 60s forever, with no budget | High | [031](031-scheduler-and-backend-limiter.md), [032](032-usage-tracking-and-budgets.md), [041](041-task-board-and-completion.md) |
| O3 | CEO silently drops worker requests (`EXECUTE_TASK` not handled) | High | [034](034-async-worker-communication.md), [040](040-project-manager-role.md) |
| O4 | Team proposals and analyses only in memory; lost on restart | High | [021](021-single-office-database.md), [044](044-project-lifecycle-persistence.md) |
| O5 | Resuming an executing project re-runs analysis | High | [025](025-lifecycle-state-machines.md), [044](044-project-lifecycle-persistence.md) |
| O6 | Concurrent regex rewrites of `project.md` overwrite each other | High | [026](026-project-document-module.md) |
| O7 | `rejectTeam` doesn't save; `stop()` exits mid-request; singleton CEO | Medium | [025](025-lifecycle-state-machines.md), [044](044-project-lifecycle-persistence.md), [020](020-composition-root-and-config.md) |
| M1 | In-memory, fire-and-forget bus; failed messages dropped | High | [023](023-unified-message-model-and-store.md), [030](030-turn-runner-and-message-leasing.md) |
| M2 | Direct messages skip the queue, so an agent runs several LLM calls at once | High | [030](030-turn-runner-and-message-leasing.md), [034](034-async-worker-communication.md) |
| M3 | Unbounded history; weak message IDs; duplicated string-based retry loop | Medium | [035](035-context-and-history-management.md), [023](023-unified-message-model-and-store.md), [036](036-llm-error-handling.md) |
| — | No rate limiting or capacity management (config keys unused) | Critical (goal) | [031](031-scheduler-and-backend-limiter.md), [032](032-usage-tracking-and-budgets.md) |
| — | Template variable defaults never applied (`{{specialization}}` renders empty) | Medium | [042](042-template-registry-and-hot-reload.md) |
| — | Event log (ADR-005) never written | High | [022](022-event-log.md) |
| — | 16 npm advisories, stale `node_modules`, flaky test exit code | High | [001](001-dependency-refresh.md), [002](002-test-suite-stability.md) |
| — | 413 lint warnings, 13 floating promises, 9.7% duplication, dead code | Medium | [003](003-lint-and-dead-code.md), [020](020-composition-root-and-config.md) |
| — | CLI: guessing `approve`, stub `worker list`, local config reads, no `--json` | Medium | [060](060-cli-foundation.md), [061](061-cli-command-structure.md) |
| — | Docs describe features and commands that don't exist | Low | [072](072-documentation-refresh.md) |

## Related design documents

- [`DESIGN.md`](../DESIGN.md): ADR-016 (project manager in every team) and the earlier ADRs, some of which these tickets supersede (ADR-004) or finally implement (ADR-005).
- [`positions/project-manager.yaml`](../positions/project-manager.yaml): the default project manager template. Its `role` field is added in [040](040-project-manager-role.md).
- [`ARCHITECTURE.md`](../ARCHITECTURE.md) and [`SCHEMAS.md`](../SCHEMAS.md): updated in [072](072-documentation-refresh.md).
