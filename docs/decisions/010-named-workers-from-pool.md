# ADR-010: Named Workers from Pool

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

Workers need identifiers. Options: UUIDs, sequential IDs, or names.

## Decision

Workers receive human names from a configurable pool (`names.txt`).

## Rationale

- **Psychological:** Easier to relate to "Alice" than "worker-7"
- **Communication:** "Ask Alice" vs "ask worker with ID abc-123"
- **Debugging:** Logs read like a story with named actors
- **Culture:** Creates office metaphor consistency

## Consequences

**Positive:**
- More engaging user experience
- Easier to remember and reference
- Fits the "office" metaphor

**Negative:**
- Name exhaustion (mitigated by numerical suffixes)
- Potential for confusion if multiple workers have similar names

## Name Management

- Names taken from `names.txt` in order
- When exhausted: `{name}-2`, `{name}-3`, etc.
- Names are unique per office instance
- Terminated worker names can be reused (optional config)
