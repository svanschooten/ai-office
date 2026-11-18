# 003 · Lint hardening and dead-code removal

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 0 · Baseline | P1 | Code quality | M | Code structure, floating promises |

## Problem

- 413 lint warnings (148 `strict-boolean-expressions`, 114 `no-console`, 72 `no-explicit-any`, 69 `prefer-nullish-coalescing`). Warnings never fail CI, so they keep growing.
- 13 floating or misused promises when `no-floating-promises` / `no-misused-promises` are enabled. The important ones:
  - async `forEach` delivery in `src/shared/message-bus.ts:107`
  - `processQueue()` started without a handler in `base-agent.ts:140`, `worker/instance.ts:250` and `ceo/agent.ts:243`
  - an async `setInterval` in `ceo/agent.ts:263`
  - async chokidar callbacks in `sync-engine.ts:37,144`
  - async `process.on('SIGTERM')` handlers in `daemon.ts:114,118`
- Unused dependencies: `crypto-js`, `inquirer` (until [061](061-cli-command-structure.md) uses it), `@types/cors`, `@typescript-eslint/eslint-plugin` and `@typescript-eslint/parser` (the `typescript-eslint` meta package is used).
- Dead code:
  - the `project_queue` table
  - `Identifiable`, `Timestamped`, `PhaseStatus`, `TeamStatus`, `WorkerName`, `mapAgentMessageTypeToIntent`, `MessagePriority.CRITICAL`
  - unused `Team*Schema` exports
  - `DaemonClient` methods without a command
- Circular imports: `http-server.ts` ↔ `resources/OfficeResource.ts` and `ProjectResource.ts` (through `DaemonInterface`).
- 9.7% duplication (28 clone groups, per fallow).
- Fallow false positives: `src/daemon/server.ts` is the daemon entry point.

## Goal

Lint becomes a real gate, and the codebase only contains code that runs.

## Tasks

- [x] Enable `@typescript-eslint/no-floating-promises` and `no-misused-promises` as errors and fix the 13 hits (`void` with a `.catch` handler, or await).
- [x] Add `--max-warnings <current count>` to `npm run lint` and lower it as warnings are fixed (ratchet).
- [x] Remove the unused dependencies and dead code listed above. Keep schemas that [040](040-project-manager-role.md), [042](042-template-registry-and-hot-reload.md) or [032](032-usage-tracking-and-budgets.md) will enforce.
- [x] Move `DaemonInterface` to `src/daemon/types.ts` to break the cycle.
- [x] Add a fallow config with `src/daemon/server.ts` and `src/cli/index.ts` as entry points.

## Acceptance criteria

- `npm run lint` fails on new warnings and on any floating promise.
- Fallow reports no unused dependencies or circular imports.

## Related

- Depends on: [001](001-dependency-refresh.md)
- Related: [020](020-composition-root-and-config.md) (removes most duplication structurally)
