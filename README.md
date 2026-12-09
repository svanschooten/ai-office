# AI.Office

A hierarchical multi-agent orchestration system that manages AI workers through a CEO-driven governance model. Users assign high-level projects to the office; the CEO analyzes requirements, assembles optimal teams from position templates, and coordinates execution with human-in-the-loop approval at critical decision points.

## Philosophy

Most agent frameworks let you spawn agents freely, leading to chaos. AI.Office treats agents like employees:

- **Positions define capabilities** (job descriptions)
- **Workers are spawned instances** (hires)
- **Teams are temporary project groups** (project forces)
- **The CEO governs everything** (management)
- **You remain in control** (board of directors)

Workers have names, not IDs. They rest when idle. They ask questions when stuck. They can be terminated. This is an office, not a server farm.

## Quick Start

You need Node.js 22.22 or later (22.x), a model backend ([LM Studio](https://lmstudio.ai) is set up by default) and, for workers that run code, Docker or Podman.

Install from the source (or `npm install -g ai-office`, once the release is published):

```bash
git clone https://github.com/svanschooten/ai-office.git
cd ai-office
npm ci
npm run build
npm install -g .
```

Start the office. It creates `~/.ai-office/` with its configuration:

```bash
ai-office start
```

Point it at your models. **The shipped setup is a lightweight starting point, not a recommendation: change it before real use.** It runs everything on one small local model, `qwen3.5-4b`, in [LM Studio](https://lmstudio.ai) at `http://localhost:1234/v1`. Load the model with a context length of at least 16k tokens. LM Studio on another machine needs "Serve on Local Network" and its address:

```bash
ai-office backend update lmstudio --url http://<host>:1234/v1
ai-office backend test lmstudio
```

Larger models do better work: give the CEO, the project managers and the positions you use the [models you choose](docs/tutorial.md#2-choose-the-models), for example a coding model for `coder`. `ai-office office doctor` shows what is missing. A hosted provider is a backend too, with its key in a variable of the daemon's environment (set it before `ai-office start`):

```bash
ai-office backend add openai --type openai --api-key-env OPENAI_API_KEY
```

Give the office a project, in its folder:

```bash
mkdir my-blog && cd my-blog
ai-office project create "Build a personal blog with markdown support" --name MyBlog
ai-office office watch
```

`watch` shows what happens until Ctrl+C. When the team proposal is in your inbox, read it and approve it, then do the same with the plan:

```bash
ai-office inbox
ai-office approve team
ai-office approve plan
ai-office board show
```

[Your first AI.Office project](docs/tutorial.md) walks through this step by step.

## Core Workflow

1. **Submit Project** → CEO receives, analyzes, and creates `.ai-office/project.md`.
2. **Refine (Optional)** → User edits `project.md` and runs `ai-office project re-evaluate`.
3. **Team Approval** → Review the proposal, adjust it if you like and approve it with `ai-office approve team`.
4. **Team Assembly** → CEO spawns workers in the project root sandbox.
5. **Plan Creation** → The lead project manager writes the execution plan in `project.md`, with input from the team.
6. **Plan Approval** → User reviews the plan and runs `ai-office approve plan`, or sends it back with `ai-office reject plan --reason "…"`.
7. **Execution** → Team works, strictly sandboxed to the project root.
8. **Completion** → When every task on the board is done or cancelled (and at least one is done), the lead project manager declares the project complete; you review, workers rest.

## Security Model

The office runs agents that read and write your files, so it assumes a model may try anything.

| Boundary | What holds it |
|---|---|
| You decide | Teams, plans and extra staff need your approval; budgets pause a project that spends too much |
| Tools | A worker gets only the tools its position lists, plus messaging and its role's. Project templates can't be written by workers |
| Files | Only inside the project folder: no `..`, no symlinks or hard links out, no `.git`, `.env*` or the project document |
| Code and commands | A disposable container that sees only the project folder, without network by default. No sandbox, no execution |
| Web | Public addresses only, checked again at every redirect |
| API | Loopback only by default; a token with scopes on every request; remote use only with TLS |
| Secrets | API keys are never returned or logged; keep them in environment variables |
| Audit | Every change is in a hash-chained event log (`ai-office events verify`) |

Not covered: a single user, who is trusted; whoever can use your account, or the Docker socket, controls the office; what you let workers read goes to the model backend you chose; text from the web or a project can steer a model within the limits above.

## Remote Setup

To reach the office from another machine, create a token, configure TLS and a listen address, then add a context there:

```bash
ai-office token create --name laptop --scopes read,interact,approve --expires 90d
ai-office context add home --url https://office:5300 --fingerprint AB:CD:… --token-env OFFICE_TOKEN
```

[Running the office on another machine](docs/deployment.md) has the whole guide, and [running the daemon](docs/operations.md) covers services and containers. Use a private network (Tailscale, WireGuard); don't expose the daemon to the internet.

## CLI Reference

The full help of every command is in the [generated reference](docs/cli.md). Every command talks to the daemon through its API, so it works the same against a daemon on another machine.

### Global Flags and Exit Codes
They go before or after the command:

| Flag | Meaning |
|---|---|
| `--json` | Print the result as JSON; errors go to stderr as `{ "error": { "code", "message", "status"? } }` |
| `-p, --project <id>` | The project to act on or filter by. Commands that need one otherwise use the project of the current folder (the nearest `.ai-office/project.json` upwards) |
| `-y, --yes` | Go ahead without asking |
| `-q, --quiet` | Print the result only |
| `--context <name>` | The daemon to talk to, instead of the current context; `local` for this machine's |

| Exit code | Meaning |
|---|---|
| 0 | Done |
| 1 | Wrong usage, or a failure without a code of its own |
| 2 | The daemon can't be reached |
| 3 | Not found |
| 4 | Not allowed |
| 5 | Conflict, or not in a state for this |

Shell completion: `source <(ai-office completion bash)` (or `zsh`; for fish, `ai-office completion fish | source`).

Commands read `ai-office <noun> <verb>`; `--help` on any of them shows examples. `start`, `stop`, `status`, `inbox`, `approve` and `reject` work without `office` in front. Nothing is guessed: a command does what it names or fails. Deleting a project, terminating a worker, revoking a token, cancelling a task and every approval or rejection ask first; without a terminal, pass `--yes`.

### Office
- `ai-office office start [--foreground] [--timeout <s>]` / `stop`: Starts the daemon and waits until it answers, or stops it.
- `ai-office office status`: Whether it answers, and what it runs.
- `ai-office office doctor`: Checks the configuration, backends and their models, execution sandbox, network safety, file permissions, disk space and database. Works without a running daemon.
- `ai-office office service install [--user]`: Writes a systemd unit. See [running the daemon](docs/operations.md), which also covers macOS and containers.
- `ai-office office watch [--types <list>] [--since <seq>]`: What happens, live (`--project` for one project). It picks up where it left off after a reconnect.
- `ai-office office logs [-n <lines>] [-f]`: The daemon's log (`admin`). With this machine's daemon down, the files are read directly.

Live commands run until Ctrl+C. With `--json` they print one JSON value per line, so `ai-office office watch --json | jq` works; messages about the connection go to stderr.

### Project Management
- `ai-office project create <description> [--name <name>] [--dir <folder>]`: Submits a new project, by default in the current directory. A folder that already holds a project is refused until that one is archived or deleted. (`project init` still works for one release.)
- `ai-office project list`: Lists all projects.
- `ai-office project show [id]`: Shows project details and spend against the budget.
- `ai-office project status [id]`: Shows the current status of a project.
- `ai-office project pause [id]` / `resume [id]`: Pauses a project, or resumes a paused or interrupted one.
- `ai-office project re-evaluate [id]`: Has the CEO re-read `project.md` and update the proposal.
- `ai-office project budget [id] [--tokens <n>] [--cost <dollars>] [--worker-tokens <n>]`: Changes what a project may spend.
- `ai-office project archive [id]`: Archives a project that has ended: its workers are terminated, its history is kept and it becomes read-only.
- `ai-office project delete [id]`: Removes a project.

### Stopping, Restarting and Crashes
`ai-office stop` starts no new turns, interrupts the running ones (their messages wait), waits up to `shutdown.timeout_seconds` (default 30) and returns once the daemon process has exited (for a daemon on another machine: once it no longer answers). The next start brings back the workers of active projects, each with the template version it was hired with, and work carries on. After a crash, projects that were staffing, planning or executing are paused with a notice in your inbox: check their files, then `ai-office project resume`. Nothing is analysed again.

### Task Board
- `ai-office board show [project] [--watch]`: The tasks with their status and owner, and each worker's current task and queue; `--watch` keeps it up to date.
- `ai-office task list [--status <status>]`, `task show <id>`: The project's tasks (`--project`, or the current folder's).
- `ai-office task cancel <id>`: Calls a task off; its project manager is told.

The lead project manager puts the work on the board (`task_create`, `task_assign`, `task_update`, `task_list`); workers report on their own tasks (`task_list_mine`, `task_start`, `task_block`, `task_submit`). A task is `ready` once its dependencies are done or cancelled, and a ready task is sent to its owner while the project is executing. The manager hears about blocked and submitted tasks. A project is complete only when the lead calls `project_complete` , every task is done or cancelled and at least one is done. `project.md` shows the board; its checkboxes mean nothing to the office. If nothing moves for `stall.minutes` (default 30, `0` turns it off), the manager is asked once, and after as long again you get one notice.

### Worker Commands
- `ai-office worker list`: Lists active workers and what they are doing.
- `ai-office worker show <name>`: A worker and what waits in its queue.
- `ai-office worker chat <name>`: Talk with a worker: each line is sent as a request, and its replies and state changes appear as they come. `/task` shows its task, `/quit` leaves. Piped lines are sent, and the command ends once they are answered.
- `ai-office worker pause <name>`: Interrupts a worker at once; its messages wait until it is resumed.
- `ai-office worker resume <name>`: Lets a paused worker work again.
- `ai-office worker terminate <name>`: Stops a worker for good.
- `ai-office worker export <name>`: Writes a worker's conversation history as markdown, one section per thread, to stdout or `--output <file>`. Works for terminated workers too.
- `ai-office worker reload <name>`: Moves a worker to the latest version of its position template at its next turn.

### Messages
- `ai-office message send <to> [text]`: Writes to `ceo`, `worker:<name>`, `pm:<project>`, `project:<id>` or `position:<position>@<project>`. `-` reads the text from stdin; `--subject`, `--intent` and `--project` are optional.
- `ai-office message list [--to <address>] [--from <address>]`, `message show <id>`.
- `ai-office message reply <id> [text]`: Answers in the same thread.

### Position Commands
- `ai-office position list [--project <id>]`: The templates the office can hire from, where each comes from and its version; invalid files are listed too.
- `ai-office position show <id>`: A template's source.
- `ai-office position new <id> --from <template>`: Copies a template into your own folder to edit.
- `ai-office position validate [paths...]`: Checks local files before you use them; without paths, reports on the daemon's templates.

### Approval Commands
Each shows what you are answering and asks before doing it.
- `ai-office approve team [project] [--pm-template <id>] [--set <slot>=<template>] [--pm-count <n>] [--budget <dollars>]`: The team proposal and your changes. `--budget-tokens` and `--budget-worker-tokens` work too.
- `ai-office approve plan [project]`: The execution plan in `project.md`; starts the work.
- `ai-office approve staff <request>`: More staff for a running team (the request ID is in your inbox).
- `ai-office reject team [project] [--reason "<what to change>"]`: With a reason, the CEO proposes a new team.
- `ai-office reject plan [project] --reason "<what to change>"`: The lead project manager revises the plan and submits it again.
- `ai-office reject staff <request>`.

### Backend Management
- `ai-office backend list`: Lists all configured LLM backends.
- `ai-office backend add <id> --type <type> [--url <url>] [--api-key-env <VAR> | --api-key <key>]`: Adds a new backend. Prefer `--api-key-env`; a literal key is stored in plain text.
- `ai-office backend update <id> [--url <url>] [--api-key-env <VAR>] [--api-key <key> | --clear-api-key]`: Updates a backend. `--clear-api-key` removes a plain-text key, for example after switching to `--api-key-env`.
- `ai-office backend test <id>`: Checks that a backend answers.
- `ai-office backend limits <id> [--max-concurrent <n>] [--rpm <n>] [--tpm <n>] [--max-tokens-per-call <n>] [--clear]`: Shows or changes a backend's limits.
- `ai-office backend usage [--project <id>] [--since <date>]`: Token usage and estimated cost per backend, model and project (`GET /api/v1/usage`). A call is one agent loop; `requests` counts the requests its steps sent to the model.
- `ai-office backend resume <id>`: Resumes the agents paused because the backend could not be used.
- `ai-office model list [-b <backendId>]`: Lists the models your backends offer. Asks the daemon, so it works against a remote office too.

### Tokens
- `ai-office token create --name <name> --scopes <list> [--expires 30d] [--projects <ids>]`: A new access token, shown once.
- `ai-office token list`: Tokens, when they expire and when they were last used.
- `ai-office token revoke <id>`: Stops a token at once.

### Remote Daemons
- `ai-office context add <name> --url <url> [--token <token> | --token-env <VAR> | --token-file <file>] [--fingerprint <sha256>] [--use]`: Saves a daemon on another machine in `~/.ai-office/cli.yaml`; the first one is used at once.
- `ai-office context list`, `ai-office context use <name|local>`, `ai-office context remove <name>`.
- `ai-office tls fingerprint`: The fingerprint of this machine's daemon certificate, for clients to pin.

See [running the office on another machine](docs/deployment.md).

### Inbox
- `ai-office inbox` (or `inbox list`) `[--watch]`: Pending questions, approval requests and resumption prompts; `--watch` shows new ones as they arrive.
- `ai-office inbox show <id>`: An item in full.
- `ai-office inbox reply <id> [text]`: Answers it.
- `ai-office inbox dismiss <id>`: Dismisses it.

### Audit Log
- `ai-office events list [--type <types...>] [--limit <n>]`: The latest events.
- `ai-office events export [--format jsonl|yaml] [--type <types...>] [--after <seq>] [-o <file>]`: The log with its hash chain.
- `ai-office events verify`: Checks that the chain is intact.

## Web UI

A browser UI for the office: your inbox and decisions (team proposals, plans, staff requests), projects with their board and messages, workers, live activity, usage and the audit log, in the four themes of [the design language](design/DESIGN.md). It lives in [`clients/web`](clients/web) and talks to the daemon through the API only.

```bash
npm run build:web
npm run start:web   # http://127.0.0.1:5310, passing the API to the daemon on :5300
```

Sign in with a token: `ai-office token create --name web --scopes read,interact,approve,admin`. See [its README](clients/web/README.md) for development and options.

## API

The daemon serves a REST API under `/api/v1`; the CLI uses nothing else. The [API reference](docs/api.md) lists the routes. [`openapi.json`](packages/contract/openapi.json) (OpenAPI 3.1, also served at `GET /api/v1/openapi.json`) describes every route, so clients can be generated from it.

| Resource | Routes |
|---|---|
| Office | `/health`, `/office/status`, `/office/execution`, `/office/ceo/queue`, `/office/logs`, `/office/doctor`, `/office/stop` |
| Projects | `/projects`, `…/:id`, `…/:id/{pause,resume,archive,re-evaluate,plan,approve-plan,reject-plan,budget,team,tasks,messages}`, `…/:id/tasks/:taskId/cancel`, `…/:id/team-proposal`, `/staff-requests/:id`, `…/:id/{approve,reject}` |
| Workers | `/workers`, `…/:id`, `…/:id/{queue,reload,pause,resume,terminate}` |
| Messages | `/messages` (list with filters; `POST` sends as you), `/messages/board`, `/messages/:id` |
| Inbox | `/inbox`, `…/:id`, `…/:id/{respond,dismiss}` |
| Positions, backends | `/positions`, `/positions/:id`, `/backends`, `…/:id/{models,test,resume}` |
| Usage, events | `/usage`, `/events` (live), `/ws`, `/office/snapshot`, `/events/{log,verify}` (audit, `admin`) |
| Access | `/auth/session`, `/auth/stream-ticket`, `/tokens`, `/tokens/:id` |

- Request bodies are JSON and every field is checked: unknown fields are refused.
- Lists take `?cursor=&limit=` (default 50, at most 200) and answer `{ "items": [...], "nextCursor": "…" }`.
- Errors are `{ "error": { "code", "message", "details"? } }`.
- Projects, teams, proposals, backends and positions are answered with an `ETag`; send it as `If-Match` with a change to have it refused (412) if the resource changed meanwhile.

After changing a route, run `npm run generate:openapi` (CI fails otherwise).

## Live Events

Clients follow the office instead of polling it: `GET /api/v1/events` streams events as server-sent events and `GET /api/v1/ws` over a WebSocket, both resumable from the last event seen. `GET /api/v1/office/snapshot` gives the state to start drawing from.

```bash
curl -N -H "Authorization: Bearer $(cat ~/.ai-office/credentials)" http://127.0.0.1:5300/api/v1/events
```

See the [event catalogue](docs/events.md) for the format, filters and every event type.

## Authentication

Every API route except `/health` and `/auth/session` needs a token.

- On its first start the daemon writes an admin token to `~/.ai-office/credentials` (only you can read it). The CLI on the same machine uses it by itself. Delete the file and restart for a new one.
- Elsewhere, use a context (below) or set `AI_OFFICE_TOKEN`. The CLI never sends the local credentials file to another host.
- `ai-office token create --name <n> --scopes <list> [--expires 30d]` makes a token and shows it once; only its hash is stored. A revoked token stops working at once.
- Clients send `Authorization: Bearer <token>`.
- Browsers can exchange a token for an `HttpOnly` session cookie (`POST /api/v1/auth/session`; send `X-Requested-With` with every request) and open streams with a single-use ticket (`POST /api/v1/auth/stream-ticket`, then `?ticket=` within 30 seconds).
- With `server.socket: true` the daemon also listens on `~/.ai-office/office.sock`. Whoever may open it (only you) needs no token: set `AI_OFFICE_SOCKET` to its path.
- Twenty failed attempts from one address within a minute and it has to wait. A credential that worked in the last day still gets in from there, so a guesser on the same network doesn't shut you out. One token holds at most 50 sessions or tickets; more end its own oldest.

### Scopes
A token only does what its scopes allow. They don't include one another, so give each client every one it needs: a client that sends messages (`interact`) usually also wants to read the replies (`read`). Common sets: `read` for a dashboard, `read,interact` for a chat client, `read,interact,approve` for you on another machine.

| Scope | Allows | Typical holder |
|---|---|---|
| `read` | status, projects, workers, boards, inbox, usage and events | dashboards, a game view |
| `interact` | send messages to agents, answer and dismiss inbox items | a chat client |
| `approve` | submit, change, approve, reject, pause, resume, archive and delete projects; set budgets; control workers | you |
| `admin` | backends, positions (also a custom template in a team proposal), tokens, stopping the daemon | the CLI on the host |

`admin` amounts to every scope: it can create a token with any scopes, and its positions decide which tools workers get. Keep it to the CLI on the host (its bootstrap token) and give other clients the scopes they need instead.

The scope of each route is in `openapi.json` (`security`). A token made with `--projects` can only touch those projects: no office-wide routes, no `admin` routes, no new projects and no moving one to another folder.

Every change asked for through the API is recorded in the event log as `api.mutation`, with the token's name and id, the route, what it was about and the status: `ai-office events export --type api.mutation` shows who approved each plan.

## Configuration

`config.yaml` and `backends.yaml` are reloaded as you save them: limits, budgets and backends apply at once. The server address, `workspace_roots`, folders, the embedding model and `execution` need a restart (the inbox says so). An invalid file is not applied.

AI.Office keeps its configuration in `~/.ai-office/config/` (`AI_OFFICE_HOME` moves it). [SCHEMAS.md](SCHEMAS.md) describes every setting.

### Global Config (`config.yaml`)
This file controls the general behavior of the office:
- `names_file`: Path to the file containing worker names.
- `default_backend`: The backend used by default if not specified in a position.
- `max_concurrent_teams`: How many projects can have a team at work at once. Further approved projects queue until one finishes or is paused.
- `max_workers_per_team`, `max_total_workers`: Hiring limits. Approving a team that would pass one is refused (HTTP 409). Workers of ended projects don't count.
- `scheduler`: One scheduler gives agents their turns, fairly across projects and by priority within a project. `max_parallel_turns` caps turns running at once; per-backend limits go in `backends.yaml`. An agent with work but no free slot is `waiting` for `capacity` (`ai-office worker list`, `ai-office status`).
- `features`: Toggle requirements like `require_team_approval` or `require_plan_approval`. With `auto_terminate_idle_workers`, a worker idle for `idle_timeout_minutes` is terminated (not while its project waits for you or for a team slot).
- `execution`: The sandbox for `execute_code` and `execute_command` (`runner: auto | docker | podman | bwrap | disabled`, `network: none | egress`, image and resource limits). Without Docker or Podman these tools are disabled; `ai-office office doctor` shows the status.
- `server`: `host` (default `127.0.0.1`: loopback only) and `port` (5300; `AI_OFFICE_PORT` overrides it). Any other `host` needs `tls` (a `cert` and `key`, or `self-signed`) or `trusted_proxy`, plus a token for your clients, or the daemon doesn't start: see [running the office on another machine](docs/deployment.md). `X-Forwarded-For` from this machine (a local web server) is believed unless `trusted_proxy` is `false`. Also `allowed_hosts` (extra Host header names; the bound address is always accepted, others get HTTP 421), `cors_origins` (default none), `rate_limit_per_minute` (per token, default 600, `0` for none), `request_timeout_seconds` (30) and `socket`. The CLI on the daemon's machine finds it by itself; elsewhere use `ai-office context add`, or `AI_OFFICE_URL`, `AI_OFFICE_TOKEN` and `AI_OFFICE_FINGERPRINT`.
- `workspace_roots`: Folders a project's `rootDirectory` must be inside. Default: your home folder, never `~/.ai-office`. If set, it must list at least one folder. `PATCH /api/v1/projects/:id` only accepts `name`, `description` and `rootDirectory`, and checks `rootDirectory` the same way.
- `turns`: How workers take their messages. An agent runs one turn at a time: its current task plus a batch of mail (`mail_batch`, `mail_tokens`), highest priority first, with waiting messages gaining `aging_per_minute`, and each conversation thread kept in order. A turn holds its messages with a lease (`lease_seconds`), so after a crash they are delivered again. A message whose turn fails is retried with backoff (`backoff_base_ms`, `backoff_max_ms`) and after `max_attempts` is marked dead, with a notice in your inbox. A worker that asks another worker a question (`ask_worker`) ends its turn and waits; the reply, or after `reply_timeout_seconds` a timeout notice, wakes it with the task it asked for.
- `budgets`: Every model call is metered (tokens, duration and, with `pricing` on a backend, estimated cost). A project's budget comes from `ai-office approve team --budget-tokens <n>` or `--budget-cost <dollars>`, `ai-office project budget`, or `budgets.project`; a worker's from its position's `limits.token_budget_per_project`. At `warn_at` you get a notice; when a budget is used up the project is paused with one in your inbox: raise it and run `ai-office project resume`. `budgets.daily` stops all turns until the next day (UTC). `budgets.turn` ends a single turn's agent loop after `max_steps` or `max_tokens`.
- `model_calls`: One policy for failed model calls. Rate limits (following `Retry-After`) and server or network errors are retried up to `max_retries` times with exponential backoff; an invalid structured answer is asked for again at most twice; a refused request fails the message at once, and a too long prompt does after one more try with a shorter history. An authentication, quota or model-not-found error pauses the agents using that backend, keeps their messages and puts one notice in your inbox: fix the backend, then run `ai-office backend resume <id>` (updating the backend or restarting also resumes).
- `model_calls.timeout_seconds`: How long one model call may take (default 600). A longer one fails as a timeout and is retried; raise it for a slow local model.
- `context`: Keeps prompts small. A worker's history is kept per conversation: one per project (its tasks, questions, answers and teammates' notes), or per task thread outside a project. A turn adds only its input and its answer to that history: tool calls and their results stay within the turn, so a worker reads a file again rather than remembering it ([ADR-026](DESIGN.md#adr-026-what-a-worker-remembers-between-turns)). A prompt holds a rolling summary plus the messages since; once there are more than the position's `limits.max_context_messages`, the older ones are folded into the summary in the background, down to half that, so a summary is made only every few turns. Summaries use `summary_backend` / `summary_model` if set (the worker's own model otherwise) and are cut to `max_summary_chars`; each history entry is cut to `max_entry_chars` in the prompt. A short note of the worker's latest work in other conversations comes with each prompt. The system prompt, tools and history are a stable prefix between summaries, so provider prompt caching applies (marked explicitly for Anthropic, which only caches prompts above a minimum size); `llm.call` events record input, output and cached tokens, under the model that made the call. Workers can keep long-term notes with the `write_note` tool (opt-in: list it in a position's `tools.allowed`) in `.ai-office/notes/<worker id>.md`: one append-only file per worker, so workers don't write over each other. Everyone can read the notes, and wiki search finds them, but `write_file` and code in the sandbox can't change them.
- `web`: Policy for `web_search` and `web_browse`. Only the public internet is reachable: loopback, private, link-local and metadata addresses are blocked, also after redirects. Options: `allow_private` (default `false`), `allowlist` / `denylist` (domain patterns: `example.com` matches only that host, `*.example.com` only its subdomains, so list both to cover both; a trailing dot is ignored), `max_redirects`, `max_bytes`, `timeout_ms` (applies to the response headers and, separately, to reading the body).

### Project Wiki
`search_wiki` finds the relevant section of the project's markdown: `.ai-office/` (wiki pages, workers' notes, `project.md`) and the documents in the project. Files are indexed by heading as they are written, within seconds; only changed sections are embedded again, in a worker thread, with a local model (`embedding_model`). Dotfiles and dot folders (other than `.ai-office`), `node_modules`, `dist`, `build`, `coverage`, `vendor`, `target`, symbolic links, files over 1 MB and anything past 2000 files or 8 folders deep are left out. A position's `workspace.forbidden_paths` are not shown to it. Only projects that can still be worked on are indexed and watched (active or paused); a completed project stops, and starts again when it is resumed or re-evaluated.

### Message Templates
The office's structured messages are Mustache markdown: `planning_kickoff`, `execution_kickoff`, `status_report`, `escalation`, `task_submission`, `project_completed`, `budget_warning`, `budget_reached` and `daily_budget`. The shipped versions are in [`templates/messages/`](templates/messages); a file of the same name in `~/.ai-office/templates/messages/` overrides one, and a position can override them in its `messages:` block. Changes apply without a restart, including the fields the tools ask for (from a worker's next turn); an invalid one is reported in your inbox and not used.

`report_status`, `escalate` and `task_submit` take the template's fields as arguments. A status report must show `status`, `done`, `next`, `blockers` and `risks`, an escalation `title` and `details`, a submission `summary`; more can be declared (`fields: [spend]` in a file's `---` frontmatter, or in the position). The fields are stored with each message: `GET /api/v1/projects/:id/messages?template=status_report`. Added fields reach a hired worker's tools after `worker reload` (a position's) or a restart (a file's).

```yaml
messages:
  status_report:
    fields: [spend]
    template: |
      {{status}} | done: {{done}} | next: {{next}}
      blockers: {{blockers}} | risks: {{risks}} | spend: {{spend}}
```

### Backends (`backends.yaml`)
Defines the LLM providers available to the office. You can configure multiple backends (e.g., LM Studio for most work and OpenAI for complex reasoning).
- **Ollama**: `url` defaults to `http://localhost:11434`.
- **OpenAI/Anthropic**: Requires `api_key_env` (name of an environment variable holding the key, recommended) or a literal `api_key`.
- **OpenAI-Compatible** (LM Studio, vLLM, llama.cpp): Requires `url`, ending in `/v1`; a key only if the server asks for one.

Optional `limits` per backend: `max_concurrent` (calls at once; the shipped `lmstudio` allows 2, for one GPU), `rpm` and `tpm` (requests and tokens per minute). `Retry-After` and rate-limit response headers hold further calls back.

The API never returns keys: backends show `has_api_key` and `api_key_source` instead. `backends.yaml` is written with `0600` permissions, and `ai-office office doctor` warns about literal keys, including unused ones left behind after switching to `api_key_env`. Logs redact secret-named fields and shorten long values.

### Name Pool (`names.txt`)
A simple text file with one name per line. When the CEO hires a worker, it picks a name from this pool to give the agent a human-like identity. If the pool is exhausted, it uses a collision strategy (like adding a numerical suffix).

## Positions & Workers

### The Idea
Positions are "job descriptions" for agents. They define what an agent is capable of, what tools they can use, and how they should behave. Workers are "employees" hired by the CEO to fill these positions for a specific project.

### Basic Definition
A position is defined in a YAML file. Templates are looked up in three places, each overriding the one before by `id`:

1. the templates that ship with AI.Office,
2. your own in `~/.ai-office/positions/`,
3. a project's in `<project>/.ai-office/positions/` (workers can't write there; read a project's templates before approving a team in a project you didn't create).

Adding a template means adding one file. The folders are watched: a valid change applies within seconds, an invalid one keeps the previous version and puts the error in your inbox. Workers keep the version they were hired with until you run `ai-office worker reload <name>`. `POST /api/v1/positions` (`{ "yaml": "…" }`) saves a template into your folder. Offices created before templates were layered have copies of the shipped ones in `~/.ai-office/positions/`; delete those you didn't change to follow updates.

Core fields include:
- `id`: Unique identifier (e.g., `coder`).
- `name`: Human-readable title (e.g., `Senior Developer`).
- `role`: `worker` (default) or `project_manager`.
- `system_prompt`: The core instructions for the LLM.
- `tools`: List of allowed capabilities (e.g., `read_file`, `web_search`).

### Project Managers
Every team has at least one project manager ([ADR-016](DESIGN.md)): a position with `role: project_manager`, `positions/project-manager.yaml` by default. The CEO adds one manager slot, or more for large projects with independent workstreams. The first manager is the **lead**: it gets the planning and execution kick-offs, hands out the work and decides when the project is complete. Further managers each own a workstream; the workers are spread over the lead and the workstreams. Workers ask scope questions to their manager (the `pm` address).

The role grants tools no other position can have: `report_status` (to the CEO; a workstream manager reports to the lead), `escalate` (a decision for your inbox), `request_staff` (staff the CEO proposes to you; answer with `ai-office approve staff <id>` or `reject staff <id>`) and `project_complete` (lead only). A manager template must also allow `manage_project_doc` and `submit_plan`. If a manager is terminated, or gives up on its work for a reason other than a failing model or backend, the project pauses and a replacement is proposed in your inbox; approving it resumes the project.

### Adjusting a Team Proposal
A proposal has one slot per hire (`pm-1`, `coder-1`, …). `PATCH /api/v1/projects/:id/team-proposal` takes `{ "operations": [...], "dry_run": false }` with `set_template`, `set_variables`, `set_model`, `add_slot`, `remove_slot`, `set_pm_count` and `set_budget`; all apply, or none (422 says why). `set_template` and `add_slot` take a `template_id`, or a `template` (YAML text) that is validated and saved in the project's `.ai-office/positions/`; its id must not be taken by a built-in or user template. The team is hired from the template versions the proposal shows, even if a template changes before you approve. Approve or reject it at `.../team-proposal/approve` and `/reject` (`{ "reason": "…" }`). Every change is recorded in the event log.

### Customization Options & Limits
You can highly customize positions:
- **Variables**: Define placeholders in the `system_prompt` (e.g., `{{specialization}}`) with defaults. `default_position_variables` in `config.yaml` overrides them per position. `{{name}}`, `{{id}}`, `{{team}}` and `{{project}}` are always there.
- **Model Defaults**: Specify which backend and model this position should prefer.
- **Workspace Limits**: Define which file extensions the worker can touch or the maximum size of their sandbox.
- **Resource Limits**: Control token budgets and context window sizes.

### Example: Custom Position
Create `~/.ai-office/positions/researcher.yaml`:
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
    - execute_command
    - read_file
    - ask_user
```

## Key Features

- **Hierarchical Governance**: the CEO manages teams, you manage the CEO
- **Position Templates**: 18 shipped roles, and your own, reloaded as you edit them
- **Named Workers**: human-readable names from a name pool
- **Approval Gates**: no team change or plan execution without your consent
- **Managed Runtime**: turns, a scheduler with per-backend limits, budgets, and recovery after restarts and crashes
- **Sandboxed Execution**: code and commands run in a disposable container that only sees the project folder
- **One Database**: projects, workers, messages and history in `office.db`
- **Audit Log**: every change as an event in a hash-chained log
- **API and Live Events**: REST, server-sent events and WebSocket, for scripts and frontends
- **Multi-Backend**: Ollama, OpenAI, Anthropic and OpenAI-compatible APIs

## Documentation

- [Your first AI.Office project](docs/tutorial.md)
- [SCHEMAS.md](SCHEMAS.md): configuration files
- [CLI reference](docs/cli.md), [API reference](docs/api.md), [event catalogue](docs/events.md)
- [Running the daemon](docs/operations.md) and [on another machine](docs/deployment.md)
- [ARCHITECTURE.md](ARCHITECTURE.md) and [DESIGN.md](DESIGN.md): how it is built, and why
- [Testing](docs/testing.md)
- [Roadmap](docs/roadmap.md): what comes next

## Project Status

The MVP, a full office without a user interface, is complete (version 0.2.0, not published to npm). The work plan it followed, `tickets/`, is in the git history.

## License

MIT
