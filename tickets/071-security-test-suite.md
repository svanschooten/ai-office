# 071 · Security test suite

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 7 · MVP readiness | P0 | Security / testing | M | C1, C2, S1–S4 |

## Goal

Every security finding has a regression test, and a new route or tool can't skip the checks.

## Tasks

- [ ] File sandbox: sibling prefix, `..`, absolute paths, symlink escape, forbidden paths, size limits ([010](010-sandbox-path-guard.md)).
- [ ] Execution: the `node:vm` escape payload, reading host files, network egress, fork bombs and memory exhaustion against the runner ([012](012-isolated-execution-runner.md)).
- [ ] Tools: a worker without `execute_*` in its template can't call them ([011](011-enforce-position-tool-allowlist.md)).
- [ ] Web: loopback, private ranges, metadata IP, redirect to private ([013](013-web-tools-ssrf-guard.md)).
- [ ] API:
  - every route requires auth and declares a scope
  - Host-header and DNS-rebinding checks
  - no secrets in any response
  - mass-assignment attempts are rejected
  - stream tickets can't be reused
  - a non-loopback bind without TLS refuses to start
- [ ] Run `npm audit --omit=dev --audit-level=high` and CodeQL (or `semgrep`) in CI.

## Acceptance criteria

- Reverting any of the fixes from tickets 010–015 or 051–053 makes a test fail.

## Related

- Depends on: [010](010-sandbox-path-guard.md), [011](011-enforce-position-tool-allowlist.md), [012](012-isolated-execution-runner.md), [013](013-web-tools-ssrf-guard.md), [014](014-secrets-handling.md), [015](015-network-lockdown.md), [051](051-authentication.md), [052](052-authorization-and-audit.md), [053](053-https-and-remote-mode.md)
