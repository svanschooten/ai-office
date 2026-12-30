# ADR-020: API Authentication with Scoped Tokens

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-11-23

## Context

The API listened on every interface without authentication.

## Decision

- Loopback by default. Any other address needs TLS (or a trusted proxy) and a
  token that is not the local CLI's, or the daemon does not start.
- Personal access tokens with the scopes `read`, `interact`, `approve` and
  `admin`, optionally limited to projects. Only SHA-256 hashes are stored.
- Browsers trade a token for an `HttpOnly` session cookie (with a required
  header against cross-site requests) and open streams with single-use tickets.
- A token can make a sign-in link (amended 2026-12-28): a code that works once,
  within a minute, for a session with the rights of that token. So a browser is
  signed in from the CLI without a token to copy.
- The optional Unix socket trusts its file permissions.
- Every route declares its scope; changes are recorded as `api.mutation`.
- Self-signed certificates are pinned by fingerprint.

## Consequences

- One mechanism for the CLI, scripts and future frontends.
- No users or passwords: multi-user support needs a new decision.
- Sessions are kept in the database by their hash only (amended 2026-12-28), so
  a restart signs nobody out. They end with their token, and when signed out.
  A session lasts 12 hours; a browser you choose to remember, until it is unused
  for 30 days, and a year at most, so that none renews itself for ever.
  Tickets and sign-in codes live in memory and end with a restart.
- A sign-in link gives nothing that its maker didn't have. Only a token makes
  one, never a session, which could otherwise renew itself for ever. The code
  goes after the `#` of the link, which browsers don't send, so that it stays
  out of server logs.
- Whoever sees a link before it is used can sign in with it: other accounts of
  a shared machine can read a browser's command line. Hence once, and a minute.
- Letting localhost in without signing in was rejected: any program on the
  machine could then control the office.
