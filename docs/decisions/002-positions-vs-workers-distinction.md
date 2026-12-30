# ADR-002: Positions vs Workers Distinction

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

We need to distinguish between:
- Role definitions (job descriptions)
- Running instances (employees)

This mirrors real-world organizations where you hire for a position.

## Decision

Separate "Positions" (templates) from "Workers" (instances):
- Positions are YAML files defining capabilities
- Workers are runtime instances spawned from positions
- Workers have names, not just IDs

## Rationale

- **Familiar metaphor:** Users understand "hiring a coder named Alice"
- **Reusability:** Same position can spawn multiple workers
- **Configuration separation:** Position defines defaults, worker can override
- **Audit trail:** Know which position a worker was spawned from

## Consequences

**Positive:**
- Clear separation of concerns
- Easy to create new workers from existing positions
- Position templates can be shared/community-created

**Negative:**
- Additional abstraction layer to understand
- More files to manage

## Naming Convention

Workers receive names from `names.txt` rather than auto-generated IDs:
- More human-friendly in CLI output
- Easier to remember and reference
- Creates psychological connection (you're working with Alice, not worker-7)
