# 013 · SSRF guard for web tools

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 1 · Security | P1 | Security | S | S4 |

## Problem

`web_browse` (`src/worker/tools/webTools.ts:295`) fetches any URL, including `http://localhost:5300` (the daemon's own API), cloud metadata addresses (`169.254.169.254`) and LAN hosts. Together with the unauthenticated API, a worker could approve its own plans or stop the daemon.

## Goal

Web tools can only reach the public internet, and only for positions that allow them.

## Tasks

- [ ] Resolve the hostname and reject loopback, private, link-local, CGNAT, multicast and IPv6 ULA ranges. Pin the resolved IP for the request so DNS rebinding can't swap it.
- [ ] Allow `http` and `https` only. Re-check every redirect hop. Cap redirects and response size. Set timeouts.
- [ ] Config: `web.allow_private: false` (opt-in for intranets), `web.denylist` and `web.allowlist` domain patterns.
- [ ] Unit tests with a fake resolver.

## Acceptance criteria

- `web_browse('http://localhost:5300/office/status')` and the metadata IP are rejected.
- A redirect from a public URL to a private address is rejected.

## Related

- Related: [015](015-network-lockdown.md), [051](051-authentication.md), [071](071-security-test-suite.md)
