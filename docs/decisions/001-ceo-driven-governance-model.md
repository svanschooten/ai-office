# ADR-001: CEO-Driven Governance Model

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

Multi-agent systems typically allow free spawning of agents, leading to:
- Unclear responsibility chains
- Resource exhaustion
- Difficult debugging
- User loss of control

We needed a governance model that provides structure while maintaining flexibility.

## Decision

Implement a hierarchical model with a permanent CEO agent as the single entry point and governance authority.

## Rationale

- **Single point of contact:** Users interact with one entity, reducing cognitive load
- **Approval gates:** CEO cannot proceed without user consent for major decisions
- **Centralized coordination:** One agent has global visibility for optimal team design
- **Accountability:** Clear chain of command for debugging and auditing

## Consequences

**Positive:**
- Clear mental model: "I tell the CEO, CEO manages the team"
- User remains in control through explicit approval gates
- Easier to debug: CEO logs show decision rationale

**Negative:**
- CEO becomes a bottleneck (acceptable for single-user system)
- CEO failure blocks entire system (mitigated by persistence)
- More complex than peer-to-peer agent networks

## Alternatives Considered

| Approach | Rejected Because |
|----------|-----------------|
| Peer-to-peer agents | Too chaotic, no governance |
| Static pre-defined teams | Not flexible enough for varying projects |
| Direct user team assembly | Too much manual work for user |
| Market-based agent selection | Overly complex for single-user |
