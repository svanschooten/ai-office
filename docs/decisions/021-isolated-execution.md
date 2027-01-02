# ADR-021: Isolated Execution

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-11-18  
**Supersedes:** ADR-006

## Context

`execute_code` ran in `node:vm`, which gives access to the host process, and a
command allowlist could be walked around (`node -e`, `git -c`).

## Decision

- Code and commands run only in a disposable Docker or Podman container (or,
  by choice, bubblewrap) that sees the project folder and nothing else, without
  network by default, as a non-root user, with resource limits.
- Without a runner the tools are disabled. There is no fallback to the host.
- The command allowlist is policy, not the boundary.
- File tools are confined to the project folder by one path guard. Positions get
  only the tools they list.

## Consequences

- Execution needs a container engine on the host.
- bubblewrap has memory, CPU and process limits only where the user's own
  systemd can set them (since 0.9.0), so it is never picked automatically.
- Workers have no workspace of their own: they work in the project folder.
