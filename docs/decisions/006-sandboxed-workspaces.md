# ADR-006: Sandboxed Workspaces

[All decisions](../../DESIGN.md)

**Status:** Superseded by ADR-021  
**Date:** 2026-05-20

## Context

Workers need file system access for:
- Reading project files
- Writing code
- Storing temporary data

But unrestricted access is dangerous (could delete user files, access secrets).

## Decision

Each worker gets a sandboxed workspace directory with:
- Configurable allowlists for file operations
- Forbidden path patterns
- Size limits
- Executable allowlists for code execution

## Rationale

- **Principle of least privilege:** Workers only access what they need
- **Containment:** Damage limited to workspace if compromised
- **Auditability:** All file operations logged

## Consequences

**Positive:**
- Security boundary between workers and host system
- Easy cleanup (delete workspace directory)
- Workers can be given "full access" for specific trusted projects

**Negative:**
- Workers cannot access arbitrary user files (must be explicitly shared)
- Path translation complexity (workspace paths vs real paths)

## Workspace Structure

```
~/.ai-office/workspaces/<worker-name>/
├── workspace/          # Main working directory
├── temp/              # Temporary files (auto-cleaned)
├── scratch/           # Scratch space
└── exports/           # Files marked for user access
```
