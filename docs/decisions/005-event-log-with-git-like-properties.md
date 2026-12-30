# ADR-005: Event Log with Git-like Properties

[All decisions](../../DESIGN.md)

**Status:** Accepted; implemented as ADR-018 describes (SQLite with a hash chain, no git storage)  
**Date:** 2026-05-20

## Context

We need an audit trail of everything that happens in the office for:
- Debugging
- Accountability
- Crash recovery
- User understanding

## Decision

Implement an append-only event log with optional git-based storage for tamper evidence.

## Rationale

- **Immutable history:** Events cannot be altered after the fact
- **Replay capability:** Can reconstruct state from event stream
- **Git integration:** Optional cryptographic verification via git hashes
- **Structured:** JSON events are queryable and processable

## Consequences

**Positive:**
- Complete audit trail
- Debugging via event inspection
- State recovery from any point in time

**Negative:**
- Storage growth (mitigated by rotation)
- Slight write overhead

## Implementation Options

| Storage | Use Case |
|---------|----------|
| Git repository | Maximum auditability, tamper-evident |
| SQLite with hash chaining | Performance, still verifiable |
| Plain JSONL | Simplicity, no verification |

**Chosen (ticket 022):** SQLite with hash chaining, in the `events` table of
`office.db` (ADR-018).
