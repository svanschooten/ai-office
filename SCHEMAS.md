# AI.Office Configuration Schemas

This document defines all YAML configuration files used by AI.Office, including validation rules, field descriptions, and examples.

## IDE Support

AI.Office provides JSON Schemas for all configuration files. You can get full IDE support (autocomplete, validation, tooltips) by adding a special comment to the top of your YAML files:

- **Backends:** `# yaml-language-server: $schema=../src/schemas/backends.schema.json`
- **Global Config:** `# yaml-language-server: $schema=../src/schemas/config.schema.json`
- **Positions:** `# yaml-language-server: $schema=../src/schemas/position.schema.json`
- **CEO Position:** `# yaml-language-server: $schema=../src/schemas/ceo-position.schema.json`

The schemas are automatically generated from the source code. To regenerate them, run:
```bash
npm run generate:schemas
```

---

## Backend Configuration

**File:** `~/.ai-office/backends.yaml`

Defines LLM providers and their connection details.

```yaml
backends:
  ollama-local:
    type: ollama
    url: http://localhost:11434
    priority: 1
    timeout: 30000
    
  openai:
    type: openai
    api_key_env: OPENAI_API_KEY
    priority: 2
    timeout: 60000
    
  anthropic:
    type: anthropic
    api_key_env: ANTHROPIC_API_KEY
    priority: 3
    
  vllm-server:
    type: openai-compatible
    url: http://localhost:8000/v1
    api_key: dummy-key
    priority: 1

schema:
  type: object
  required: [backends]
  properties:
    backends:
      type: object
      additionalProperties:
        type: object
        required: [type]
        properties:
          type:
            type: string
            enum: [ollama, openai, anthropic, openai-compatible]
            description: "Provider type"
          url:
            type: string
            format: uri
            description: "API endpoint (required for ollama, openai-compatible)"
          api_key_env:
            type: string
            pattern: "^[A-Za-z_][A-Za-z0-9_]*$"
            description: "Name of the environment variable holding the key (preferred)"
          api_key:
            type: string
            description: "Literal API key, stored in plain text (doctor warns)"
          priority:
            type: integer
            minimum: 1
            description: "Fallback priority (lower = higher priority)"
          timeout:
            type: integer
            default: 30000
            description: "Request timeout in milliseconds"
```

### Field Details

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `type` | string | Yes | Provider type. Determines API format |
| `url` | string | Conditional | Required for `ollama` and `openai-compatible` |
| `api_key_env` | string | Conditional | Name of the environment variable holding the key. Preferred; wins over `api_key` |
| `api_key` | string | Conditional | Literal key (plain text; `doctor` warns). One of `api_key_env`/`api_key` is required for `openai`, `anthropic` |
| `priority` | integer | No | Fallback order when primary backend fails |
| `timeout` | integer | No | Request timeout in milliseconds |

---

## Position Template

**File:** `~/.ai-office/positions/<name>.yaml`

Defines a job role. Workers are spawned from positions.

```yaml
# positions/coder.yaml
id: coder
name: "Software Developer"
description: "Writes, reviews, and debugs code"
icon: "💻"

# Default model configuration
default_backend: ollama-local
default_model: codellama
default_brave_mode: false

# System prompt template
system_prompt: |
  You are an expert software developer specializing in {{specialization}}.
  You write clean, well-documented code.
  You always consider edge cases and write tests.
  
  When given a project:
  1. Analyze requirements
  2. Plan implementation
  3. Write code
  4. Test if possible
  
  Ask for clarification when requirements are unclear.

# Variable substitutions for system prompt
variables:
  - name: specialization
    default: "general"
    description: "Primary coding specialization"

# Allowed tools
tools:
  allowed:
    - read_file
    - write_file
    - execute_code
    - execute_command
    - ask_user
    - ask_worker
  
  # Tool-specific configuration
  # Both tools run in the isolated execution sandbox (see Global Configuration)
  execute_code:
    languages: [javascript, python]  # javascript | python | bash
    timeout: 60000

  execute_command:
    allowed_commands: [ls, git, npm]  # policy; isolation comes from the sandbox
    timeout: 60000

# Execution sandbox overrides for this position (optional)
execution:
  image: "node:22-bookworm"  # container image with the tools this position needs
  network: none              # none | egress

# Workspace configuration
workspace:
  sandbox_path: "./workspace"
  max_size_mb: 100
  allowed_extensions: [".js", ".ts", ".py", ".json", ".md", ".txt"]
  forbidden_paths: ["../", "/etc", "/usr"]

# Resource limits
limits:
  max_concurrent_projects: 1
  max_context_messages: 50
  token_budget_per_project: 100000

schema:
  type: object
  required: [id, name, system_prompt]
  properties:
    id:
      type: string
      pattern: "^[a-z][a-z0-9-]*$"
      description: "Unique identifier (kebab-case)"
    name:
      type: string
      maxLength: 50
      description: "Human-readable position name"
    description:
      type: string
      maxLength: 200
    icon:
      type: string
      description: "Single emoji representing the role"
    default_backend:
      type: string
      description: "Reference to backends.yaml key"
    default_model:
      type: string
      description: "Model identifier (provider-specific)"
    default_brave_mode:
      type: boolean
      default: false
      description: "Auto-execute without approval"
    system_prompt:
      type: string
      minLength: 50
      description: "Base system prompt with optional {{variables}}"
    variables:
      type: array
      items:
        type: object
        required: [name]
        properties:
          name:
            type: string
            pattern: "^[a-z][a-z0-9_]*$"
          default:
            type: string
          description:
            type: string
    tools:
      type: object
      properties:
        allowed:
          type: array
          items:
            type: string
            enum: [read_file, write_file, execute_code, execute_command, web_search, web_browse, generate_image, generate_video, ask_user, ask_worker]
    workspace:
      type: object
      properties:
        sandbox_path:
          type: string
          default: "./workspace"
        max_size_mb:
          type: integer
          default: 100
        allowed_extensions:
          type: array
          items: { type: string }
        forbidden_paths:
          type: array
          items: { type: string }
    limits:
      type: object
      properties:
        max_concurrent_projects:
          type: integer
          default: 1
          maximum: 1
        max_context_messages:
          type: integer
          default: 50
        token_budget_per_project:
          type: integer
```

### Built-in Positions

These positions ship with AI.Office and cannot be deleted. All positions have access to `read_file`, `write_file`, `list_files`, `manage_project_doc`, and `ask_worker` by default (if not restricted).

| Position | Description | Default Tools |
|----------|-------------|---------------|
| `coder` | Software development | `read_file`, `write_file`, `execute_code`*, `ask_user` |
| `designer` | UI/UX and graphics | `read_file`, `write_file`, `generate_image`*, `ask_user` |
| `researcher` | Information gathering | `web_search`, `web_browse`, `read_file`, `ask_user` |
| `writer` | Content creation | `read_file`, `write_file`, `web_search`, `ask_user` |
| `tester` | QA and validation | `read_file`, `write_file`, `execute_code`*, `ask_user` |
| `proofreader` | Editing and grammar | `read_file`, `write_file`, `ask_user` |
| `analyst` | Data analysis | `read_file`, `execute_code`*, `web_search`, `ask_user` |
| `architect` | System design | `read_file`, `web_search`, `ask_user` |
| `hr` | HR and recruitment | `web_search`, `read_file`, `ask_user` |
| `legal` | Legal and compliance | `web_search`, `read_file`, `ask_user` |
| `math` | Mathematics and modeling | `execute_code`*, `web_search`, `read_file`, `ask_user` |
| `physicist` | Physics and simulations | `execute_code`*, `web_search`, `read_file`, `ask_user` |
| `economist` | Economic and market analysis | `execute_code`*, `web_search`, `read_file`, `ask_user` |
| `civil-engineer` | Infrastructure design | `execute_code`*, `web_search`, `read_file`, `ask_user` |
| `mechanical-engineer` | Mechanical systems design | `execute_code`*, `web_search`, `read_file`, `ask_user` |
| `marketer` | Marketing and strategy | `web_search`, `read_file`, `ask_user` |
| `manager` | Team coordination | `read_file`, `ask_user` |
| `ceo` | **Special** - See below | All management tools |

*\* Note: Tools marked with asterisk are planned but implementation may be missing or partial.*

### Execution sandbox

`execute_code` and `execute_command` never run on the host. Each call runs in a fresh, disposable sandbox:

- **Container runner** (Docker or Podman): only the project folder is mounted, read-write at `/workspace`. The process runs as a non-root user, with all capabilities dropped, a read-only root filesystem, no network (unless `network: egress`), and memory, CPU and pids limits.
- **bwrap runner** (Linux, opt-in): bubblewrap namespaces with only `/usr` (read-only) and the project folder visible. It has no memory, CPU or pids limits, so prefer a container runner.

Inside the project folder, the sandbox follows the same rules as the file tools. Paths matching the forbidden patterns (the defaults plus the position's `workspace.forbidden_paths`) are protected:

- `.git` and `.ai-office/project.md` are read-only. `git status` and `git log` work, but commits, hooks and git config can't be written from the sandbox.
- `.env`, `.env.*`, the worker databases and other forbidden paths are hidden: they appear empty, and writes to them are discarded. `node_modules` is not scanned.

The image is pulled before the first run, outside the tool's timeout. Output is capped, and processes are killed at their timeout; a timed-out container is force-removed. If no runner is available, the execution tools are disabled and `ai-office office doctor` explains why. A failed detection is retried after 30 seconds, so starting Docker later enables execution for new workers. With rootless Docker, containers run as container root, which is the host user.

---

## CEO Position (Special)

**File:** `~/.ai-office/positions/ceo.yaml` (System-managed, partially editable)

The CEO position is permanent and has restricted customization.

```yaml
id: ceo
name: "Chief Executive Officer"
description: "Coordinates all office activities"
icon: "👔"

# User-configurable
backend: ollama-local
model: llama3.2
user_prompt_extension: |
  You have a particular focus on security and code quality.
  You prefer to over-communicate rather than under-communicate.

# System-managed (read-only)
system_prompt: |
  You are the CEO of AI.Office. Your responsibilities:
  
  1. TASK ANALYSIS
     - Break down high-level projects into specific subprojects
     - Identify required skills and estimate complexity
     - Flag any ambiguous requirements
  
  2. TEAM DESIGN
     - Propose optimal team composition from available positions
     - Justify each position selection
     - For larger teams (3+ workers), consider adding a 'manager' to help with coordination and offload work from you
     - Estimate resource requirements
  
  3. COORDINATION
     - Facilitate collaborative planning sessions
     - Monitor execution and identify blockers
     - Relay progress updates to user
  
  4. GOVERNANCE
     - Never proceed without user approval for team changes
     - Escalate worker questions when needed
     - Terminate underperforming workers (with consent)
  
  {{user_prompt_extension}}
  
  Remember: You serve at the pleasure of the user. Ask for approval.

# CEO-specific capabilities
capabilities:
  can_spawn_workers: true
  can_terminate_workers: true
  can_create_teams: true
  can_modify_teams: true
  requires_approval_for: [team_creation, team_modification, plan_execution, specialized_spawn]

schema:
  type: object
  required: [id, backend, model]
  properties:
    id:
      const: "ceo"
      description: "Fixed value"
    backend:
      type: string
      description: "Backend reference from backends.yaml"
    model:
      type: string
      description: "Model for CEO reasoning"
    user_prompt_extension:
      type: string
      maxLength: 2000
      description: "Appended to system prompt, not replacing it"
```

### CEO Configuration Rules

- `system_prompt` core cannot be modified (marked as system-managed)
- `user_prompt_extension` is appended to system prompt
- All CEO actions in `requires_approval_for` require explicit user consent
- CEO cannot be terminated or paused

---

## Worker Instance

**File:** `~/.ai-office/workers/<name>/config.yaml`

Created automatically when CEO spawns a worker. User should not edit directly.

```yaml
id: worker-alice-1
name: "Alice"
position: coder
team: team-abc-123

# Runtime configuration (inherited from position, can be overridden)
backend: ollama-local
model: codellama
brave_mode: false

# Spawn metadata
spawned_by: ceo
spawned_at: 2026-05-20T10:00:00Z
spawn_reason: "Project requires code implementation"

# Status
status: active
current_project: project-xyz-789

# Position variables (resolved at spawn time)
variables:
  specialization: "frontend"

schema:
  type: object
  required: [id, name, position, backend, model, spawned_by, spawned_at, status]
  properties:
    id:
      type: string
      pattern: "^worker-[a-z]+-[0-9]+$"
    name:
      type: string
      description: "Human-readable name from names.txt"
    position:
      type: string
      description: "Reference to position ID"
    team:
      type: string
      description: "Reference to team ID (null if unassigned)"
    backend:
      type: string
    model:
      type: string
    brave_mode:
      type: boolean
    spawned_by:
      type: string
      enum: [ceo, user]
    spawned_at:
      type: string
      format: date-time
    spawn_reason:
      type: string
      maxLength: 500
    status:
      type: string
      enum: [active, paused, terminated]
    current_project:
      type: string
    variables:
      type: object
```

---

## Team Configuration

**File:** `~/.ai-office/teams/<id>.yaml`

Created by CEO after user approves team proposal.

```yaml
id: team-abc-123
name: "Weather Dashboard Team"
project: "Build a weather dashboard with location search"

# Lifecycle
status: executing
created_at: 2026-05-20T10:00:00Z
approved_at: 2026-05-20T10:05:00Z
started_at: 2026-05-20T10:10:00Z

# Members
members:
  - worker_id: alice-1
    position: coder
    role: "Frontend Developer"
    responsibilities: ["Implement UI", "Integrate API"]
    
  - worker_id: bob-1
    position: designer
    role: "UI Designer"
    responsibilities: ["Create mockups", "Define color scheme"]

# Execution Plan
plan:
  version: 1
  created_at: 2026-05-20T10:08:00Z
  approved_at: 2026-05-20T10:10:00Z
  
  phases:
    - id: phase-1
      name: "Research"
      description: "Find suitable weather API"
      assigned_to: alice-1
      status: completed
      dependencies: []
      estimated_duration: "30m"
      
    - id: phase-2
      name: "Design"
      description: "Create UI mockups"
      assigned_to: bob-1
      status: executing
      dependencies: [phase-1]
      estimated_duration: "1h"
      
    - id: phase-3
      name: "Implementation"
      description: "Build frontend and integrate API"
      assigned_to: alice-1
      status: pending
      dependencies: [phase-2]
      estimated_duration: "2h"

# Approval tracking
approvals:
  team_composition:
    requested_at: 2026-05-20T10:02:00Z
    approved_at: 2026-05-20T10:05:00Z
    approved_by: user
    
  plan_execution:
    requested_at: 2026-05-20T10:08:00Z
    approved_at: 2026-05-20T10:10:00Z
    approved_by: user

schema:
  type: object
  required: [id, project, status, members, plan]
  properties:
    id:
      type: string
      pattern: "^team-[a-z0-9-]+$"
    name:
      type: string
    project:
      type: string
      description: "High-level project description"
    status:
      type: string
      enum: [forming, planning, awaiting_approval, executing, completed, terminated]
    members:
      type: array
      minItems: 1
      items:
        type: object
        required: [worker_id, position, role]
        properties:
          worker_id:
            type: string
          position:
            type: string
          role:
            type: string
            maxLength: 50
          responsibilities:
            type: array
            items: { type: string }
    plan:
      type: object
      required: [phases]
      properties:
        phases:
          type: array
          items:
            type: object
            required: [id, name, description, assigned_to, status]
            properties:
              id:
                type: string
              name:
                type: string
              description:
                type: string
              assigned_to:
                type: string
                description: "Worker ID"
              status:
                type: string
                enum: [pending, executing, completed, blocked]
              dependencies:
                type: array
                items: { type: string }
              estimated_duration:
                type: string
                description: "Human-readable duration estimate"
```

---

## Global Configuration

**File:** `~/.ai-office/config.yaml`

Office-wide settings.

```yaml
# Naming
names_file: "./names.txt"
name_collision_strategy: "numerical_suffix"  # or "random_suffix"

# Paths
data_directory: "~/.ai-office"
log_directory: "~/.ai-office/log"

# Defaults
default_backend: ollama-local
default_position_variables:
  coder:
    specialization: "general"

# Limits
max_concurrent_teams: 3
max_workers_per_team: 5
max_total_workers: 15

# Features
features:
  auto_terminate_idle_workers: false
  idle_timeout_minutes: 60
  require_plan_approval: true
  require_team_approval: true

# Logging: one file per day in log_directory (see docs/operations.md)
logging:
  level: info
  format: json          # terminal output of a foreground daemon; files are always JSON
  retention_days: 30    # 0 keeps every file

# Execution sandbox for execute_code and execute_command
execution:
  runner: auto            # auto (docker, then podman) | docker | podman | bwrap | disabled
  network: none           # none | egress
  image: "node:22-bookworm"
  memory_mb: 512
  cpus: 1
  pids: 256
  max_output_bytes: 1000000
  env: {}                 # extra variables; the daemon environment is never passed on

# Worker turns: how agents claim, batch and retry their messages
turns:
  lease_seconds: 120      # a crashed turn's messages come back after this
  max_attempts: 5         # then the message is dead, with a notice in the inbox
  mail_batch: 10          # most mail messages in one turn
  mail_tokens: 4000       # rough token budget for one turn's mail
  aging_per_minute: 1     # priority a waiting message gains per minute
  backoff_base_ms: 5000   # first retry delay, doubled per attempt (with jitter)
  backoff_max_ms: 300000
  max_urgent_per_turn: 3  # urgent messages put into a running turn
  reply_timeout_seconds: 600  # a worker waiting on ask_worker is woken after this

# Scheduling: which agent runs a turn next. Per-backend limits
# (max_concurrent, rpm, tpm) go in backends.yaml
scheduler:
  max_parallel_turns: 8

# Spending limits. Cost is estimated from the `pricing` in backends.yaml
budgets:
  project:                # default budget of a project; optional
    tokens: 2000000
    cost: 5
  daily:                  # for the whole office, per day (UTC); optional
    cost: 20
  warn_at: 0.8            # warn at this share of a budget
  turn:
    max_steps: 20         # optional
    max_tokens: 200000    # one turn's agent loop stops here

# Failed model calls: rate limits and server or network errors are retried
model_calls:
  max_retries: 3
  backoff_base_ms: 1000   # doubled per retry (with jitter); Retry-After wins
  backoff_max_ms: 30000

# Prompt context: per-thread history, the last limits.max_context_messages
# messages plus a rolling summary of the rest
context:
  summary_backend: ollama-local  # optional: a cheaper model for summaries
  summary_model: llama3.2:3b     # (defaults to the worker's own)
  max_summary_chars: 4000
  max_entry_chars: 8000         # one history entry, as the prompt shows it

schema:
  type: object
  properties:
    names_file:
      type: string
      default: "./names.txt"
    data_directory:
      type: string
      default: "~/.ai-office"
    max_concurrent_teams:
      type: integer
      default: 3
    max_workers_per_team:
      type: integer
      default: 5
    features:
      type: object
      properties:
        require_team_approval:
          type: boolean
          default: true
        require_plan_approval:
          type: boolean
          default: true
```

---

## Templating (Mustache)

AI.Office uses [Mustache](https://mustache.github.io/) for logic-less templating in several areas to ensure consistent and flexible communication.

### Supported Areas

1.  **System Prompts:** Both `Position` and `CEO` configurations support Mustache variables in their `system_prompt` field.
2.  **Project Documents:** The `.ai-office/project.md` file is generated and updated using a Mustache template.
3.  **Team Communication:** Instructions delegated from the CEO to workers use templates.

### Available Variables

#### Worker System Prompts
Workers have access to several built-in variables, plus any custom variables defined in their position:
- `{{name}}`: The worker's assigned name (e.g., "Alice").
- `{{id}}`: The worker's unique identifier (e.g., "worker-alice-1").
- `{{team}}`: The ID of the team the worker belongs to.
- `{{project}}`: The ID of the current project being worked on.
- `{{variable_name}}`: Any custom variables defined in the `variables` section of the position YAML.

#### CEO System Prompts
- `{{user_prompt_extension}}`: Custom instructions provided by the user in `ceo.yaml`.

### Example Usage

```yaml
system_prompt: |
  You are {{name}}, an expert {{specialization}}.
  You are working on project {{project}} as part of {{team}}.
```

---

## Validation

All configurations are validated on load using Zod schemas. Validation errors include:

- **File path** where error occurred
- **Line number** (for YAML parsing errors)
- **Field path** (e.g., `backends.ollama-local.url`)
- **Expected vs received** type/value
- **Suggestion** for common mistakes

Example error:

```
ERROR: Invalid configuration in ~/.ai-office/positions/coder.yaml

Field: tools.allowed[3]
Expected: one of [read_file, write_file, execute_code, execute_command, web_search, web_browse, generate_image, generate_video, ask_user, ask_worker]
Received: "run_code"
Did you mean: "execute_code"?
```

---

## Environment Variables

Configuration files do **not** expand `${VAR}` references: `api_key: ${OPENAI_API_KEY}` would be used as a literal key. Put the variable's name in `api_key_env` instead:

```yaml
api_key_env: OPENAI_API_KEY
```

The daemon reads the variable when it calls the backend. If it is unset or empty, a literal `api_key` (if any) is used instead.
