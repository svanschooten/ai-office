# ADR-011: Teams as Temporary Project Groups

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

Workers need to collaborate on projects. How do we group them?

## Decision

Teams are temporary groups created for specific projects and terminated when done.

## Rationale

- **Project-oriented:** Matches how real teams form around initiatives
- **Resource management:** Teams and their workers can be cleaned up
- **Isolation:** Projects don't interfere with each other
- **Flexibility:** Different team compositions for different projects

## Consequences

**Positive:**
- Clear project boundaries
- Easy to terminate entire projects
- Workers can participate in multiple teams over time (sequentially)

**Negative:**
- Overhead of team creation/destruction
- Workers cannot be in multiple teams simultaneously (by design)

## Lifecycle

```
Forming → Planning → Executing → Completed → Archived
↑         ↑          ↑            ↑
User      User       Auto         User
approves  approves   execution    reviews
team      plan                    output
```
