# 015 · Network lockdown (quick win before full auth)

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 1 · Security | P0 | Security | S | S3 |

## Problem

`HttpServer.listen()` calls `app.listen(port)`, which binds every interface. The API has no authentication. Anyone on the network can:

- submit a project with any `rootDirectory`, then approve it, which leads to code execution
- read API keys
- `PATCH` internal objects with the raw request body
- stop the daemon with `POST /office/stop`

Any website you visit can also reach `localhost:5300` through DNS rebinding.

## Goal

Close the open door now, before the full auth work in wave 5.

## Tasks

- [x] Bind to `127.0.0.1` by default. `server.host` in `config.yaml` can change it, and the daemon logs a loud warning for non-loopback addresses until [053](053-https-and-remote-mode.md) lands.
- [x] Middleware that only allows expected Host headers (`localhost:<port>`, `127.0.0.1:<port>`, `[::1]:<port>`, plus configured names) and returns 421 otherwise.
- [x] Add `GET /health` (no data, no auth) for liveness checks.
- [x] Limit request bodies (`express.json({ limit: '256kb' })`).
- [x] Reject a project's `rootDirectory` unless it is inside a configured `workspace_roots` list (default: the user's home folder minus `~/.ai-office`).

## Acceptance criteria

- `curl http://<lan-ip>:5300/office/status` is refused by default.
- A request with `Host: evil.example` gets 421.

## Related

- Blocks: [051](051-authentication.md), [053](053-https-and-remote-mode.md)
- Related: [014](014-secrets-handling.md), [013](013-web-tools-ssrf-guard.md)
