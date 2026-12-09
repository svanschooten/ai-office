# AI.Office configuration

Every YAML file AI.Office reads. All of them live in the office home (`~/.ai-office/`, or `AI_OFFICE_HOME`), except a project's own templates.

| File | What | Reloaded |
|---|---|---|
| `config/config.yaml` | [Office settings](#global-configuration) | as you save it (see [what needs a restart](#reloading)) |
| `config/backends.yaml` | [Model backends](#backends) | as you save it |
| `positions/*.yaml` | [Your position templates](#position-templates) | as you save them |
| `positions/ceo.yaml` | [The CEO](#ceo) | at the next start |
| `templates/messages/*.md` | [Message templates](#message-templates) | as you save them |
| `config/names.txt` | Worker names, one per line | at the next start |
| `cli.yaml` | [CLI contexts](docs/deployment.md), written by `ai-office context` | each command |

An invalid file is refused with the field and the reason; a running office keeps the previous version and puts a notice in your inbox. Values are not expanded: `${VAR}` is taken literally.

## IDE support

JSON Schemas generated from the code (`npm run generate:schemas`) give completion and validation. Add one line to a file:

```yaml
# yaml-language-server: $schema=../packages/core/schemas/position.schema.json
```

`backends.schema.json`, `config.schema.json`, `position.schema.json` and `ceo-position.schema.json` are in [`packages/core/schemas/`](packages/core/schemas) (also in the `@ai-office/core` package).

## Backends

`config/backends.yaml`

```yaml
backends:
  lmstudio:
    type: openai-compatible
    url: http://localhost:1234/v1
    limits:
      max_concurrent: 2          # calls at once
  ollama-local:
    type: ollama
    url: http://localhost:11434
  anthropic:
    type: anthropic
    api_key_env: ANTHROPIC_API_KEY
    timeout: 60000
    limits:
      rpm: 50
      tpm: 100000
      max_tokens_per_call: 8000
    pricing:                      # per model, US dollars per million tokens
      claude-sonnet-4-5:
        input_per_mtok: 3
        output_per_mtok: 15
  vllm:
    type: openai-compatible
    url: http://localhost:8000/v1
    api_key: dummy-key
```

| Field | Meaning |
|---|---|
| `type` | `ollama`, `openai`, `anthropic` or `openai-compatible` (`fake` is [for tests](docs/testing.md#the-fake-backend)) |
| `url` | The endpoint. Needed for `openai-compatible` (LM Studio: `http://<host>:1234/v1`); Ollama defaults to `http://localhost:11434` |
| `api_key_env` | Name of the environment variable holding the key (preferred; wins over `api_key`) |
| `api_key` | A literal key, stored in plain text (`doctor` warns). `openai` and `anthropic` need one of the two |
| `timeout` | Milliseconds, for listing and testing models (default 30000) |
| `limits` | `max_concurrent`, `rpm`, `tpm`, `max_tokens_per_call` (the longest answer, reasoning included); a missing limit is no limit |
| `pricing` | Per model: `input_per_mtok`, `output_per_mtok`, for cost estimates and cost budgets |
| `priority` | Accepted, no effect yet |

The daemon reads `api_key_env` when it calls the backend. The API never returns a key, and writes the file with `0600` permissions.

## Position templates

A position is a job description. Templates are found in three places, each overriding the one before by `id`:

1. the ones that ship with AI.Office (`positions/` in the package),
2. yours, in `~/.ai-office/positions/`,
3. a project's, in `<project>/.ai-office/positions/`.

A worker keeps the version it was hired with until `ai-office worker reload <name>`. Check a file with `ai-office position validate <file>`.

```yaml
id: coder
name: "Software Developer"
description: "Writes, reviews, and debugs code"
icon: "💻"
role: worker                      # worker (default) | project_manager

default_backend: lmstudio
default_model: qwen3.5-4b

system_prompt: |
  You are {{name}}, an expert developer specializing in {{specialization}}.
  You write clean code and test it.

variables:
  - name: specialization
    default: "general"
    description: "Primary coding specialization"

tools:
  allowed: [read_file, write_file, list_files, execute_command, ask_user, ask_worker]
  execute_code:
    languages: [javascript, python]   # javascript | python | bash
    timeout: 60000
  execute_command:
    allowed_commands: [ls, git, npm]  # policy; the sandbox is the boundary
    timeout: 60000

execution:                        # overrides of the office's sandbox
  image: "node:22-bookworm"
  network: none                   # none | egress

workspace:
  max_size_mb: 100                # without .git, node_modules and .ai-office
  allowed_extensions: [".ts", ".md", ""]   # "" allows files without one
  forbidden_paths: ["secrets/", "*.pem"]   # added to the defaults

limits:
  max_context_messages: 50        # history kept before it is summarised
  max_task_steps: 20              # model steps in a turn on a task
  max_message_steps: 8            # model steps in a turn that only answers messages
  token_budget_per_project: 500000

messages:                         # this position's own message templates
  status_report:
    fields: [spend]
    template: |
      {{status}} | done: {{done}} | next: {{next}}
      blockers: {{blockers}} | risks: {{risks}} | spend: {{spend}}
```

| Field | Required | Notes |
|---|---|---|
| `id` | yes | `a-z`, digits and `-`, starting with a letter |
| `name` | yes | At most 50 characters |
| `system_prompt` | yes | At least 50 characters; [Mustache](#templating) |
| `role` | no | Only a `project_manager` template can manage a team |
| `description`, `icon` | no | Shown to the CEO and to you |
| `default_backend`, `default_model` | no | What its workers run on; a team proposal can change it |
| `variables` | no | `name`, `default`, `description` |
| `tools` | no | See below |
| `execution`, `workspace`, `limits`, `messages` | no | As above |
| `default_brave_mode`, `workspace.sandbox_path`, `limits.max_concurrent_projects` | no | Accepted, no effect yet |

`limits.max_task_steps` (default 20) and `limits.max_message_steps` (default 8) end a worker's turn after that many model steps: the first for a turn on a task, the second for a turn that only answers messages. Each takes 1 to 100, and the office's `budgets.turn.max_steps` caps both.

The forbidden paths always include `.git/`, `.env`, `.env.*`, `.ai-office/project.md`, `.ai-office/positions/` and office databases. Workers' notes in `.ai-office/notes/` can be read, but only grow through `write_note`.

### Tools

| Tool | What | Granted |
|---|---|---|
| `read_file`, `write_file`, `list_files` | Files in the project folder | when listed |
| `search_wiki` | Search the project's markdown | when listed |
| `web_search`, `web_browse` | The public web | when listed |
| `execute_code`, `execute_command` | Code and commands in the [sandbox](#execution-sandbox) | when listed, and a runner is available |
| `manage_project_doc`, `submit_plan` | The project document and the plan | when listed; a manager must list both |
| `ask_user`, `ask_worker`, `write_note` | Questions and long-term notes | when listed |
| `notify_worker`, `respond`, `mark_handled` | Messaging | always |
| `task_list_mine`, `task_start`, `task_block`, `task_submit` | Your own tasks | to every `worker` |
| `task_create`, `task_assign`, `task_update`, `task_list`, `report_status`, `escalate`, `request_staff`, `project_complete` | Running a project | to every `project_manager` |

A position listing an unknown tool, or another role's, is invalid.

### Shipped positions

`analyst`, `architect`, `civil-engineer`, `coder`, `designer`, `economist`, `hr`, `legal`, `manager`, `marketer`, `math`, `mechanical-engineer`, `physicist`, `project-manager`, `proofreader`, `researcher`, `tester`, `writer`. `ai-office position show <id>` prints one.

## CEO

`positions/ceo.yaml` in your home, else the shipped one.

```yaml
id: ceo                           # fixed
name: "Chief Executive Officer"
backend: lmstudio
model: qwen3.5-4b
user_prompt_extension: |          # at most 2000 characters
  Prefer small teams.
system_prompt: |                  # shows the extension as {{user_prompt_extension}}
  You are the CEO of AI.Office. …
  {{user_prompt_extension}}
```

`tools` and `tools.approval_required` are accepted and have no effect: what the CEO may do is fixed in code, and team, plan and staff changes always wait for you.

## Message templates

Mustache markdown for the office's structured messages. A file in `~/.ai-office/templates/messages/` replaces the shipped one of the same name, and a position's `messages:` block replaces both for its workers. The names, their required fields and how to add fields are in the [README](README.md#message-templates).

## Global configuration

`config/config.yaml`. Every setting is optional; the values shown are the defaults unless marked otherwise.

```yaml
names_file: "~/.ai-office/config/names.txt"
name_collision_strategy: numerical_suffix   # or random_suffix
data_directory: "~/.ai-office"
log_directory: "~/.ai-office/log"
embedding_model: "Xenova/all-MiniLM-L6-v2"  # or `hash`: offline, matches words only
default_backend: lmstudio                   # no default
default_position_variables:                 # no default
  coder: { specialization: "frontend" }

max_concurrent_teams: 3
max_workers_per_team: 5
max_total_workers: 15
workspace_roots: ["~"]            # folders projects may be in; default your home

features:
  auto_terminate_idle_workers: false
  idle_timeout_minutes: 60
  require_plan_approval: true     # no effect: approval is always required
  require_team_approval: true     # no effect: approval is always required

logging:                          # see docs/operations.md
  level: info                     # error | warn | info | debug
  format: json                    # of the terminal; files are always JSON
  retention_days: 30              # 0 keeps every file

server:                           # see docs/deployment.md
  host: 127.0.0.1                 # elsewhere needs tls or trusted_proxy, and a token
  port: 5300                      # AI_OFFICE_PORT overrides it
  # tls: self-signed              # or { cert: path, key: path }
  # trusted_proxy: true           # or addresses of the proxy that terminates TLS
  allowed_hosts: []               # extra Host header names
  cors_origins: []
  rate_limit_per_minute: 600      # per token; 0 for none
  request_timeout_seconds: 30
  # socket: true                  # also a Unix socket only you can open

execution:
  runner: auto                    # auto (docker, then podman) | docker | podman | bwrap | disabled
  network: none                   # none | egress
  image: "node:22-bookworm"
  memory_mb: 512
  cpus: 1
  pids: 256
  max_output_bytes: 1000000
  env: {}                         # extra variables; the daemon's are never passed on

web:
  allow_private: false
  allowlist: []                   # when not empty, only these hosts
  denylist: []                    # `example.com` or `*.example.com`
  max_redirects: 5
  max_bytes: 5000000
  timeout_ms: 30000

turns:
  lease_seconds: 120              # a crashed turn's messages come back after this
  max_attempts: 5                 # then a message is dead, with a notice
  mail_batch: 10
  mail_tokens: 4000
  aging_per_minute: 1             # priority a waiting message gains
  backoff_base_ms: 5000
  backoff_max_ms: 300000
  max_urgent_per_turn: 3
  reply_timeout_seconds: 600      # a worker waiting for a reply is woken after this

scheduler:
  max_parallel_turns: 8

shutdown:
  timeout_seconds: 30             # how long stopping waits for running turns

stall:
  minutes: 30                     # quiet executing projects are chased; 0 turns it off

budgets:
  # project: { tokens: 2000000, cost: 5 }   # no default
  # daily: { cost: 20 }                     # whole office, per day (UTC)
  warn_at: 0.8
  turn:
    max_tokens: 200000
    # max_steps: 20

model_calls:
  max_retries: 3
  backoff_base_ms: 1000
  backoff_max_ms: 30000

context:
  summary_backend: lmstudio      # a cheaper model for summaries, as
  summary_model: qwen3.5-4b      # shipped; no default: the worker's own
  max_summary_chars: 4000
  max_entry_chars: 8000
```

### Reloading

`config.yaml` and `backends.yaml` apply as you save them, except the server address and its other `server` settings, `workspace_roots`, folders, `embedding_model` and `execution`, which need a restart (your inbox says so).

### Execution sandbox


`execute_code` and `execute_command` never run on the host. Each call runs in a fresh, disposable sandbox:

- **Container runner** (Docker or Podman): only the project folder is mounted, read-write at `/workspace`. The process runs as a non-root user, with all capabilities dropped, a read-only root filesystem, no network (unless `network: egress`), and memory, CPU and pids limits.
- **bwrap runner** (Linux, opt-in): bubblewrap namespaces with only `/usr` (read-only) and the project folder visible. It has no memory, CPU or pids limits, so prefer a container runner.

Inside the project folder, the sandbox follows the same rules as the file tools. Paths matching the forbidden patterns (the defaults plus the position's `workspace.forbidden_paths`) are protected:

- `.git`, `.ai-office/project.md`, `.ai-office/positions/` and `.ai-office/notes/` are read-only. `git status` and `git log` work, but commits, hooks and git config can't be written from the sandbox.
- `.env`, `.env.*`, the worker databases and other forbidden paths are hidden: they appear empty, and writes to them are discarded. `node_modules` is not scanned.

The image is pulled before the first run, outside the tool's timeout. Output is capped, and processes are killed at their timeout; a timed-out container is force-removed. If no runner is available, the execution tools are disabled and `ai-office office doctor` explains why. A failed detection is retried after 30 seconds, so starting Docker later enables execution for new workers. With rootless Docker, containers run as container root, which is the host user.

## Templating

[Mustache](https://mustache.github.io/) without logic, in system prompts and message templates. A worker's system prompt can use:

| Variable | Value |
|---|---|
| `{{name}}`, `{{id}}` | The worker's name and id |
| `{{team}}`, `{{project}}` | Their ids |
| `{{lead}}`, `{{workstream}}` | For project managers |
| `{{your_variable}}` | From the template's `variables`, its default, `default_position_variables` or the team proposal |
