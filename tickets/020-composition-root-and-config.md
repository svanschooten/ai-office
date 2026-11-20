# 020 · Composition root and typed configuration

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 2 · Foundation | P0 | Architecture | M | Code structure: config paths, singletons, circular imports |

## Problem

- Config is found with `path.join(__dirname, '..', '..', '..')` in about 6 places. `getConfigDir()` silently falls back to the repository's `config/` when `~/.ai-office/config` is missing, so dev and installed builds behave differently.
- `backends.yaml` is read from disk separately by `resolveModelConfig` (on every agent creation), `BackendRegistry` and `Office`.
- `CEOWorker`, `ModelService`, `EmbeddingService` and `DaemonClient` are singletons, and tests need `resetInstance()` to work around that.
- `Office` holds the CEO as `any` to hide a circular dependency. Resources import `DaemonInterface` from `http-server.ts`, which imports them back.
- `CEOWorker` (1,221 lines) mixes lifecycle, inbox, hiring and markdown editing.

## Goal

One function builds the whole office from a typed config object. Dependencies are passed in, never looked up globally.

## Tasks

- [x] `src/config/`: load `config.yaml`, `backends.yaml` and positions once at startup from one resolved home folder (`AI_OFFICE_HOME`). Validate with Zod. Return a typed `OfficeConfig`.
- [x] Bundled defaults are copied to the home folder on first run (this already happens). After that, runtime code never reads the repository's `config/`.
- [x] `src/composition.ts`: `createOffice(config)` creates the stores, services, scheduler, agents and API server, and returns `{ start, stop }`.
- [x] Remove the singletons. Tests build their own instances.
- [x] Introduce interfaces (`ProjectService`, `InboxService`, `HiringService`) so `Office` no longer needs a reference to the CEO.
- [x] Adopt the layered folder structure: `core/`, `store/`, `runtime/`, `agents/`, `tools/`, `api/`, `cli/`, where each layer only imports from layers above it. Enforce it with an ESLint `no-restricted-imports` rule.

Notes:

- Layer order is `core → config → store → runtime → tools → agents → api → cli`. `tools/` comes before `agents/` because agents build their tools. Pure modules used by several layers (tool catalog, file-system guard, message bus, service interfaces) live in `core/`.
- `config/` and `positions/` are now shipped in the npm package, so a global install has defaults to copy.

## Acceptance criteria

- `grep -r "__dirname, '..'" src` returns only the composition root and the bundled-defaults locator.
- No `static instance` left in `src/`.
- The daemon behaves the same from `dist/` and from a global install.

## Related

- Depends on: [003](003-lint-and-dead-code.md)
- Blocks: [021](021-single-office-database.md), [024](024-backend-service.md), [031](031-scheduler-and-backend-limiter.md), [042](042-template-registry-and-hot-reload.md)
