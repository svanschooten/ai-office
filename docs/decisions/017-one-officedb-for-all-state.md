# ADR-017: One office.db for All State

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-11-20  
**Supersedes:** ADR-004

## Context

Per-worker databases, a database per project for file hashes and a LanceDB
store per project made cross-worker queries (boards, status) expensive,
spread migrations over four schemas and lost team proposals on restart.

## Decision

All state lives in one libSQL database, `~/.ai-office/office.db`, in WAL
mode. Schema changes are numbered migrations tracked with
`PRAGMA user_version` (`packages/daemon/src/store/migrations/`). Each table has a
repository in `packages/daemon/src/store/repositories/`; no SQL lives outside `store/`.
Statements and transactions run one at a time. Only the scheduler's look at
who has work goes over a second connection, `Database.reads`, which can't
write and waits for no transaction; the turn chooses its input again.
Embeddings use libSQL's native `F32_BLOB` vectors in `doc_chunks`.

## Consequences

- One query answers questions across workers and projects.
- A daemon restart keeps projects, proposals, workers and queues.
- LanceDB (and its native dependency tree) is gone.
- Version 0.2 imported existing `ceo.db` and `worker.db` files once, when
  it created `office.db`. Since 0.3.0 they can't be imported: the daemon
  doesn't start on an office with only a `ceo.db`, and says to start 0.2
  first.
- The markdown in each project's `.ai-office/` folder stays the readable,
  portable layer.
