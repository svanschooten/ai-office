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

# Check for questions or approval requests
ai-office questions

# List all tasks
ai-office task list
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

## CLI Reference

The `ai-office` command provides several subcommands to manage the office, backends, and tasks.

### General Commands
- `ai-office start`: Starts the CEO agent daemon in the background.
- `ai-office stop`: Stops the running CEO agent daemon.
- `ai-office status`: Displays the current status of the office (active tasks, teams, and workers).
- `ai-office welcome`: Shows a welcome message.

### Task Management
- `ai-office task create <description>`: Submits a new high-level task to the CEO.
- `ai-office task list`: Lists all tasks and their current status.
- `ai-office task get <id>`: Shows detailed information about a specific task in JSON format.
- `ai-office task update <id> <json>`: Updates task properties (requires a JSON string).
- `ai-office task pause <id>`: Pauses execution of a task.
- `ai-office task delete <id>`: Removes a task from the system.

### Team Management
- `ai-office task team get <taskId>`: Shows the team assigned to a task.
- `ai-office task team update <taskId> <json>`: Updates the team composition for an active task.
- `ai-office approve <teamId>`: Approves a proposed team so execution can begin.
- `ai-office reject <teamId>`: Rejects a proposed team.

### Backend Management
- `ai-office backend list`: Lists all configured LLM backends.
- `ai-office backend add <id> --type <type> [--url <url>] [--api-key <key>]`: Adds a new backend. Supported types: `ollama`, `openai`, `anthropic`, `openai-compatible`.
- `ai-office backend get <id>`: Shows backend configuration.
- `ai-office backend update <id> <json>`: Updates backend configuration.

### Inquiries & Models
- `ai-office questions`: Lists all pending questions from workers or approval requests from the CEO.
- `ai-office models list [-b <backendId>]`: Discovers and lists available models from your configured backends.

## Configuration

AI.Office stores its configuration in the `config/` directory (or `~/.ai-office/` if installed globally).

### Global Config (`config.yaml`)
This file controls the general behavior of the office:
- `names_file`: Path to the file containing worker names.
- `default_backend`: The backend used by default if not specified in a position.
- `max_concurrent_teams`: Limit on how many projects can run at once.
- `features`: Toggle requirements like `require_team_approval` or `require_plan_approval`.

### Backends (`backends.yaml`)
Defines the LLM providers available to the office. You can configure multiple backends (e.g., a local Ollama for coding and OpenAI for complex reasoning).
- **Ollama**: Requires `url`.
- **OpenAI/Anthropic**: Requires `api_key`.
- **OpenAI-Compatible**: Requires `url` and `api_key`.

### Name Pool (`names.txt`)
A simple text file with one name per line. When the CEO hires a worker, it picks a name from this pool to give the agent a human-like identity. If the pool is exhausted, it uses a collision strategy (like adding a numerical suffix).

## Positions & Workers

### The Idea
Positions are "job descriptions" for agents. They define what an agent is capable of, what tools they can use, and how they should behave. Workers are "employees" hired by the CEO to fill these positions for a specific task.

### Basic Definition
A position is defined in a YAML file in the `positions/` directory. Core fields include:
- `id`: Unique identifier (e.g., `coder`).
- `name`: Human-readable title (e.g., `Senior Developer`).
- `system_prompt`: The core instructions for the LLM.
- `tools`: List of allowed capabilities (e.g., `read_file`, `web_search`).

### Customization Options & Limits
You can highly customize positions:
- **Variables**: Define placeholders in the `system_prompt` (e.g., `{{specialization}}`) that the CEO can fill when spawning a worker.
- **Model Defaults**: Specify which backend and model this position should prefer.
- **Workspace Limits**: Define which file extensions the worker can touch or the maximum size of their sandbox.
- **Resource Limits**: Control token budgets and context window sizes.

### Example: Custom Position
Create a `positions/researcher.yaml`:
```yaml
id: researcher
name: "Lead Researcher"
system_prompt: |
  You are an expert researcher. Your goal is to find accurate information 
  about {{topic}} and summarize it.
variables:
  - name: topic
    default: "general subjects"
tools:
  allowed:
    - web_search
    - read_file
    - ask_user
```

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
