# ADR-013: Native Node.js Events for Communication

[All decisions](../../DESIGN.md)

**Status:** Superseded by ADR-018  
**Date:** 2026-05-21

## Context

Inter-agent communication and system-wide notifications require a pub/sub mechanism. We initially considered a bespoke implementation.

## Decision

Use Node.js's native `events.EventEmitter` as the foundation for the `EventBus`.

## Rationale

- **No reinventing the wheel:** Use well-tested, high-performance native APIs
- **Familiarity:** Most Node.js developers understand the `EventEmitter` pattern
- **Robustness:** Native implementation handles edge cases (like `maxListeners` warnings) automatically

## Consequences

**Positive:**
- Simplified codebase
- Reliable listener management
- Easy to extend with wildcard support or async iterators if needed

**Negative:**
- Native `emit` is synchronous; our `EventBus` wrapper adds async support to maintain existing API expectations.
