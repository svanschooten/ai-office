# ADR-014: Persistent Daemon for CLI State

[All decisions](../../DESIGN.md)

**Status:** Accepted; the API and its security are ADR-020  
**Date:** 2026-05-28

## Context

The AI.Office CLI is a short-lived process. When a user runs `ai-office start`, the CEO agent is initialized in memory, but once the command finishes, the process exits and the agent's state is lost. Subsequent commands like `ai-office status` create new, uninitialized instances.

## Decision

Implement a persistent background daemon process that hosts the `CEOAgent`. The CLI will act as a client communicating with this daemon via a local HTTP server.

## Rationale

- **State Persistence:** The CEO agent can maintain its memory, active projects, and team state across multiple CLI invocations.
- **Background Execution:** Long-running projects (like team analysis or worker management) can continue even when the user is not actively interacting with the CLI.
- **Centralization:** A single daemon ensures only one CEO is running per office, preventing conflicts.
- **Simplicity:** Using a local HTTP server provides a cross-platform way for the CLI to interact with the daemon.

## Consequences

**Positive:**
- `ai-office status` accurately reflects the state of the running office.
- Projects can continue in the background.
- Clear separation between the UI (CLI) and the business logic (CEO/Daemon).

**Negative:**
- Additional complexity (Client-Server communication).
- Requires managing the lifecycle of the daemon process (start/stop).
- Potential for port conflicts (defaulting to 5300).

## Communication Protocol

- **Protocol:** HTTP over localhost
- **Default Port:** 5300
- **Format:** JSON

## Daemon Lifecycle

- **Start:** `ai-office start` spawns the daemon process detached.
- **Stop:** `ai-office stop` sends a request to the daemon to shut down gracefully.
- **Auto-start:** Any command could potentially auto-start the daemon if it's not running (optional).
- **Web UI** (amended 2026-12-28): `ai-office start --web` spawns the web UI's server as a process of its own, installed with the CLI in the same version, and `stop` ends both. The daemon doesn't serve the page itself: it stays an API, the web UI can also run on another machine, and either restarts without the other.
