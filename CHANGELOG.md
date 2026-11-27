# Changelog

## 0.2.0 (unreleased)

The MVP: a complete office without a user interface.

### Changed

- **Breaking:** the API is versioned under `/api/v1`, needs a token and listens on loopback only by default.
- **Breaking:** commands are `ai-office <noun> <verb>`. `approve` and `reject` name what they answer; `project init` stays as an alias of `project create` for this release.
- All state is in one database, `office.db`; the databases of 0.1.0 are imported once.
- Every team has a project manager. Work is tracked on a task board, which decides when a project is complete.
- Code and commands run only in a Docker, Podman or bubblewrap sandbox.

### Added

- A turn-based runtime: one scheduler with per-backend limits, token and cost budgets, retries, pause and terminate within one step, and recovery after restarts and crashes.
- Asynchronous worker communication, an inbox for escalations and message templates.
- Position templates in three layers with hot reload, and adjustable team proposals.
- Access tokens with scopes, HTTPS with a pinned self-signed or your own certificate, live events over SSE and WebSocket, and an OpenAPI description.
- A CLI for every task, against a local or a remote daemon, with `--json`.
- A hash-chained audit log, `office doctor`, logs, a systemd unit and a container image.
- Wiki search over a project's documents.

### Fixed

- Security findings of the November 2026 audit: sandbox escapes through `execute_code` and file tools, ignored tool allowlists, requests to private addresses and an unauthenticated API.
- Input piped to `worker chat` could be lost.

## 0.1.0

The first prototype.
