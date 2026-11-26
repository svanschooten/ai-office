# 053 · HTTPS and remote mode

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 5 · API | P0 | Security / deployment | M | S3, goal "server runs on a host" |

## Problem

The daemon only speaks plain HTTP. Running it on a separate host (the goal) means credentials and project content travel unencrypted.

## Goal

The daemon can safely be reached from other machines, over HTTPS (REST and SSE) and WSS (WebSocket), with TLS configured explicitly.

## Tasks

- [x] `server` config: `host`, `port`, `tls: { cert, key }` or `tls: self-signed` (generated and saved, with its fingerprint printed for the client to pin), `trusted_proxy` (to run behind Caddy or nginx, which then terminates TLS).
- [x] Remote mode: binding to a non-loopback address **refuses to start** unless TLS (or `trusted_proxy`) is configured **and** at least one non-bootstrap token exists.
- [x] Security headers with `helmet` (HSTS when TLS is on), an explicit CORS origin list (empty by default), request size and time limits, per-token rate limiting (`express-rate-limit`).
- [x] `ai-office context add <name> --url https://host:5300 --token … [--fingerprint …]` ([060](060-cli-foundation.md)). Done here with `context list`, `use` and `remove`; 060 builds on `contexts.yaml`.
- [x] Deployment docs: a home server with Tailscale or WireGuard (recommended), and with a Caddy reverse proxy.

## Acceptance criteria

- `server.host: 0.0.0.0` without TLS fails at startup with a clear message.
- The CLI can manage a remote daemon over HTTPS with a pinned self-signed certificate.

## Related

- Depends on: [015](015-network-lockdown.md), [051](051-authentication.md)
- Related: [063](063-daemon-lifecycle.md), [072](072-documentation-refresh.md)
