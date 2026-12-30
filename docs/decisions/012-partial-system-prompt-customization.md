# ADR-012: Partial System Prompt Customization

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

The CEO has a fixed core system prompt defining its responsibilities. Users want some customization.

## Decision

CEO system prompt is hardcoded core + user-provided extension appended.

## Rationale

- **Consistency:** Core CEO behavior is guaranteed
- **Flexibility:** Users can add domain-specific guidance
- **Safety:** Cannot override critical safety instructions

## Consequences

**Positive:**
- Predictable CEO behavior
- Customization without breaking governance

**Negative:**
- Limited customization compared to full prompt editing
- User must work within constraints

## Example

```yaml
# System-managed (read-only)
"You are the CEO of AI.Office. Your responsibilities: ..."

# User extension (appended)
"You have a particular focus on security and code quality.
You prefer to over-communicate rather than under-communicate."
```
