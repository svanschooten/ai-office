# ADR-003: Human-in-the-Loop by Default

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

AI agents can make mistakes, hallucinate, or take unintended actions. We need to balance autonomy with safety.

## Decision

Require explicit user approval for:
- Team formation
- Plan execution
- Specialized worker spawning
- Team modifications

Workers can be configured with "brAIve mode" to auto-execute within their plan, but this is opt-in per-worker.

## Rationale

- **Safety first:** User reviews before significant resource commitment
- **Transparency:** User sees what the system is planning before it acts
- **Trust building:** User learns system capabilities through proposals

## Consequences

**Positive:**
- Prevents runaway agent scenarios
- User maintains situational awareness
- Mistakes caught before execution

**Negative:**
- Slower execution (approval latency)
- User must be present for approvals
- Risk of user becoming approval bottleneck

## Mitigations

- CEO can batch approvals: "Approve all phases?" vs step-by-step
- Workers can ask clarifying questions to reduce approval rounds
- brAIve mode available for trusted workers on well-understood projects
