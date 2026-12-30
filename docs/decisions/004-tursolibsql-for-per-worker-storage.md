# ADR-004: Turso/libSQL for Per-Worker Storage

[All decisions](../../DESIGN.md)

**Status:** Superseded by ADR-017  
**Date:** 2026-05-20

## Context

Each worker needs:
- Conversation history
- Long-term memory (embeddings)
- Project queue
- State persistence

Options: Shared PostgreSQL, SQLite files, in-memory only, or Turso/libSQL.

## Decision

Use Turso/libSQL with one database file per worker.

## Rationale

- **Isolation:** Worker data is completely separated
- **Portability:** Single file per worker, easy to backup/inspect
- **Vector search:** Native F32_BLOB support for embeddings
- **Mastra integration:** Default storage for Mastra
- **Serverless-ready:** Easy migration to Turso cloud later

## Consequences

**Positive:**
- Strong data isolation between workers
- Easy to query/debug individual worker memory
- ACID compliance for state management
- No external database server required

**Negative:**
- Many small files vs one big database
- Harder to run cross-worker analytics
- File descriptor limits at very high worker counts (not expected)

## Schema Design

Each worker database includes:
- `conversations`: Chat history with vector embeddings
- `projects`: TODO queue
- `memories`: Long-term RAG storage
- `state`: Current status for crash recovery
