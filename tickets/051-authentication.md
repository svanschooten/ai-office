# 051 · Authentication: tokens, sessions and stream tickets

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 5 · API | P0 | Security | M | S3 |

## Problem

There is no authentication. The planned frontends have different constraints:

| Client | Can send an auth header? | Realtime |
|---|---|---|
| Web app (browser) | On `fetch`: yes. On `EventSource` / browser `WebSocket`: no | SSE or WebSocket |
| Flet (Python) | Yes | WebSocket or SSE |
| Game engine (Godot, Unity) | Yes | WebSocket |
| CLI | Yes | SSE |

## Goal

One token-based scheme that all clients use, with two small browser adapters. Without a UI in the MVP, the browser adapters are built and tested but nothing uses them yet.

## Tasks

- [ ] Personal access tokens: 32 random bytes, prefixed (`aio_…`), shown once. Only a SHA-256 hash is stored (`api_tokens`: id, name, hash, scopes, created, last_used, expires, revoked).
- [ ] Bootstrap: on first start, write an admin token to `~/.ai-office/credentials` (`0600`). The CLI reads it automatically on the same machine.
- [ ] `Authorization: Bearer <token>` for every native client.
- [ ] Browser session: `POST /api/v1/auth/session` with a token returns an `HttpOnly; Secure; SameSite=Strict` cookie. Cookie requests must also carry an `X-Requested-With` header (CSRF protection on top of SameSite).
- [ ] Stream tickets: `POST /api/v1/auth/stream-ticket` returns a single-use ticket valid for 30 seconds, used as `?ticket=` on SSE and WebSocket connections.
- [ ] CLI: `ai-office token create --name <n> --scopes <list> [--expires 30d]`, `token list`, `token revoke`.
- [ ] Compare tokens in constant time. Rate-limit failed authentication attempts.
- [ ] Optional Unix socket for the CLI with `0600` permissions, where the socket's permissions act as authentication.

## Acceptance criteria

- Every `/api/v1` route except `/health` and `/auth/*` returns 401 without valid credentials.
- A revoked token stops working immediately.
- A stream ticket can't be reused.

## Related

- Depends on: [015](015-network-lockdown.md), [050](050-api-v1-contract.md)
- Blocks: [052](052-authorization-and-audit.md), [053](053-https-and-remote-mode.md), [054](054-event-stream.md), [060](060-cli-foundation.md)
