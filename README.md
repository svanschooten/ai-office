# AI.Office

A hierarchical multi-agent orchestration system that manages AI workers through a CEO-driven governance model. Users assign high-level tasks to the office; the CEO analyzes requirements, assembles optimal teams from position templates, and coordinates execution with human-in-the-loop approval at critical decision points.

## Philosophy

Most agent frameworks let you spawn agents freely, leading to chaos. AI.Office treats agents like employees:

- **Positions define capabilities** (job descriptions)
- **Workers are spawned instances** (hires)
- **Teams are temporary project groups** (task forces)
- **The CEO governs everything** (management)
- **You remain in control** (board of directors)

Workers have names, not IDs. They rest when idle. They ask questions when stuck. They can be terminated. This is an office, not a server farm.

## Quick Start

```bash
# Install
npm install -g ai-office

# Configure a backend (Ollama, OpenAI, etc.)
ai-office backend add ollama-local --type=ollama --url=http://localhost:11434

# Start the CEO
ai-office start

# Assign your first task
ai-office task create "Build a personal blog with markdown support"
# The CEO will analyze, propose a team, and wait for your approval before starting the project
```

## Core Workflow

1. **Submit Task** → CEO receives and analyzes
2. **Team Proposal** → CEO designs team based on available positions
3. **Your Approval** → Review positions, names, estimated costs
4. **Team Assembly** → CEO spawns workers, assigns names from config/names.txt
5. **Plan Creation** → Team collaborates on execution plan
6. **Plan Approval** → You review phases, dependencies, worker assignments
7. **Execution** → Team works, CEO coordinates, workers ask questions when needed
8. **Completion** → Team delivers, you review, workers rest or are terminated

## Key Features

- **Hierarchical Governance**: CEO manages teams, you manage the CEO
- **Position Templates**: Pre-defined roles (coder, designer, researcher, writer, analyst, architect, hr, legal, math, physicist, economist, marketer, civil-engineer, mechanical-engineer, etc.) with configurable defaults
- **Named Workers**: Human-readable names from customizable name pools
- **Approval Gates**: No team changes or plan execution without explicit consent
- **Sandboxed Execution**: Workers operate in isolated directories with configurable tool access
- **Persistent Memory**: Each worker has Turso/libSQL database for conversation and context
- **Git-like Event Log**: Complete audit trail of all office activities
- **Multi-Backend**: Ollama, OpenAI, Anthropic, vLLM, and OpenAI-compatible APIs

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md) - Technical architecture and component design
- [DESIGN.md](DESIGN.md) - Design decisions, patterns, and rationale
- [SCHEMAS.md](SCHEMAS.md) - YAML configuration schemas (with JSON Schema IDE support)

## Project Status

This project is in active development. See [TODO.md](TODO.md) for the current roadmap.

## License

MIT
