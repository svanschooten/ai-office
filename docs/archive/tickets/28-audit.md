# A short audit, of what is new

Phase 28. [Roadmap](../../roadmap.md)

**[An audit](#design) of what is new since 0.7.1,** and of how those parts meet, as each was
reviewed by itself. A pull request for each finding. [The full audit](../../tickets/30-full-audit.md) comes in 0.9.0.

## Design

Done by someone who didn't write the code: at least a fresh session with that one task, and
preferably also a person. The full one covers the file guard, the sandbox, the checks on each API
route, the office's keys, connections, and git. What it finds gets a test that fails
without the fix, as with the [faults of phase 7](../phases-0-to-9.md#faults-to-fix-first).

## Outcome (2026-12-30)

No way in for an outsider and no leak of keys was found in what was read. What was found, in restoring
a backup, in the file tools and in the sandbox, was fixed in 0.8.0, each with a test that fails without
the fix. Most of it was judged by reading; what wasn't looked at is for [the full
audit](../../tickets/30-full-audit.md).
