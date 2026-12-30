# ADR-008: CLI-First, GUI-Later

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-05-20

## Context

We want both CLI and GUI interfaces. Need to decide which to build first.

## Decision

Build CLI first as the primary interface. GUI is a later wrapper around the core.

## Rationale

- **Core functionality:** CLI forces clean API design
- **Power users:** CLI is faster for experienced users
- **Remote access:** CLI over SSH is trivial
- **Testing:** Easier to test CLI than GUI
- **Foundation:** GUI will consume same APIs as CLI

## Consequences

**Positive:**
- Solid foundation before adding complexity
- CLI remains useful for automation/scripting
- API design validated by real usage

**Negative:**
- Steeper learning curve for non-technical users
- Delayed visual feedback (office floor visualization)
