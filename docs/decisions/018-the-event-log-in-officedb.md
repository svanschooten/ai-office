# ADR-018: The Event Log in office.db

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-11-20  
**Updates:** ADR-005, supersedes ADR-013

## Context

The log of ADR-005 was never written. State changes were announced on an
in-memory bus, so a crash lost them and no client could catch up.

## Decision

One append-only `events` table. Each row has a sequence number and a hash over
the previous row's hash and its own content. An `EventBus` commits an event
first and only then tells in-process subscribers; a change that must not be
separated from its event appends it in the same transaction. Live streams read
the table from each client's position.

## Consequences

- `events verify` detects an edited or removed row. It does not stop someone
  who can rewrite the whole file: export the log if you need a copy elsewhere.
- Clients resume without loss.
- State is not rebuilt from events; the other tables hold it.
- The log grows without rotation.
