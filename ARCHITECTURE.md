# AI.Office architecture

AI.Office is a daemon that runs a small company of LLM agents: a CEO that takes in projects, project managers that plan them and workers that carry them out. You approve what matters, over a CLI or an HTTP API. This page describes how it is built; [DESIGN.md](DESIGN.md) records why.

```mermaid
flowchart TB
  CLI[CLI] -->|REST, SSE| API
  Browser -->|HTTP| Web[Web UI server]
  Web -->|passes /api/v1 on| API
  Other[Other clients] -->|REST, SSE, WebSocket| API
  subgraph Daemon
    API[HTTP API] --> Agents[CEO, project managers, workers]
    Agents --> Runtime[Scheduler, turn runner, services]
    Agents --> Tools
    Runtime --> Store[(office.db)]
    API --> Store
    Tools --> Sandbox[Docker / Podman / bwrap]
    Tools --> Files[Project folders]
  end
  Runtime --> Backends[Model backends]
```

## Repository

One runtime, many clients. The repository is an npm workspace; each package has one job and ESLint (`eslint.config.mjs`) enforces who may import whom.

| Package | Holds | May import |
|---|---|---|
| `packages/core` (`@svanschooten/ai-office-core`) | The kernel (types, errors, paths, lifecycle machines) and the configuration built on it, with the bundled `config/`, `positions/` and `templates/` | nothing |
| `packages/contract` (`@svanschooten/ai-office-contract`) | The HTTP API as `openapi.json`, generated types, the generated client and `FetchApiClient`, which carries it over `fetch`. No Node modules, so a browser can use it | nothing |
| `packages/daemon` (`@svanschooten/ai-office-daemon`) | The daemon: store, runtime, tools, agents and the API server | core |
| `packages/cli` (`@svanschooten/ai-office`) | The commands, and how Node connects `FetchApiClient` to the daemon (pinned HTTPS, Unix socket) | core, contract |
| `clients/web` (`@svanschooten/ai-office-web`) | The web UI, a Vue app, and the small server that serves it | contract |

A client reaches the daemon only through the API, using the contract. The CLI is one such client, the web UI (`clients/web`) another.

There is one exception, at the package level only. `ai-office start` runs the daemon on this machine, so the CLI package depends on `@svanschooten/ai-office-daemon` and finds its entry point with `require.resolve` (`packages/cli/src/daemon-entry.ts`). It runs that program and imports none of its code. Installing the CLI therefore installs the daemon too.

The same goes for the web UI. `ai-office start --web` runs its server (`clients/web/server/serve.mjs`) as a process of its own beside the daemon, and `stop` ends both; the CLI finds it again in `~/.ai-office/web.json`. The server has no state and no rights: it serves the built page and passes `/api/v1` on to the daemon, whose address it reads from `endpoint.json`. So the page and the API share one origin, the browser's cookie is the daemon's, and either process can restart without the other.

CI checks a part of the repository only when it, or what it builds on, changed (`.github/scripts/changed-areas.sh`).

## Layers

Inside the daemon (and, for its configuration, in core) code is split into layers, lowest first. A layer imports only from the ones before it.

| Layer | Holds |
|---|---|
| `core/` | Types and rules with no I/O of their own to speak of: messages, events, lifecycle state machines, the path guard, errors, logging |
| `config/` | Configuration files, their Zod schemas, position and message templates |
| `store/` | `office.db`: migrations and one repository per table. No SQL lives elsewhere |
| `runtime/` | Services the agents run on: scheduler, turn runner, message service, budgets, model calls, backends, execution runners, wiki indexing |
| `tools/` | What workers can do: files, web, code and commands, and the tool registry |
| `agents/` | The CEO, project managers and workers, and the `Office` that holds projects and teams |
| `api/` | The HTTP server, authentication, routes and event streams |

`packages/daemon/src/composition.ts` is the composition root: the one place that builds everything from the configuration and passes dependencies in. Nothing is looked up globally. `server.ts` and `daemon.ts` next to it run it as a process with a PID file and signal handling.

## Runtime

### Messages and lanes

All communication is one type, `Message`, stored in the `messages` table: between agents, from you, to your inbox, and the CEO's own work. `MessageService` writes a row per recipient in one transaction before anything is delivered, so a message to an agent that is not running, or lost in a crash, is still there.

Addresses are `ceo`, `user`, `worker:<id or name>`, `position:<position>@<project>`, `pm:<project>` and `project:<id>`.

Each message travels in a lane:

| Lane | Meaning | Default for |
|---|---|---|
| `task` | Work to do; a turn takes at most one | `request`, `delegate` |
| `mail` | Something to read; a turn takes a batch | every other intent |
| `control` | A signal to the runtime, never shown to a model | pause, terminate |

A message is `pending`, then `reserved` while a turn leases it, then `completed`. It can be `waiting` (a task parked until a question it asked is answered), `awaiting_user`, `cancelled` or, after `turns.max_attempts` failures, `dead` with a notice in your inbox.

### Turns

An agent does one thing at a time: a turn. `TurnRunner` claims the input (the most urgent task plus a batch of mail, with older messages gaining priority and each thread kept in order) under a lease, runs the agent, and commits in one transaction: acknowledge each message by id, save the conversation, defer what was not handled. The messages of a turn that failed, or could not be saved, are retried with backoff. News of a blocked or handed-in task stays in its manager's queue until the manager decides on the task; after five turns without a decision it no longer starts turns, the user gets a notice, and it comes along with the manager's next turn.

Delivery is at least once. What a failed or interrupted turn already did, such as files written or messages sent, is not undone; its retried input says so.

Pausing or terminating a worker, or pausing a project, aborts the running turn, including its model call and sandboxed processes. Urgent mail (from you, or the CEO relaying your answer) is put into a running turn at its next step.

### Scheduler

One scheduler decides which agent runs next. An agent is runnable when it has input, no running turn, is not paused, its project may run and its backend has room. Projects take turns round-robin; within a project the most urgent input goes first. Nothing polls: it looks again when a message is sent, a turn ends, a slot frees, or a timer for a retry, lease or rate limit fires. Each round first asks, in one query, which agents have open messages or waits; only their queues are read.

Around each model call:

- **Limits** (`runtime/backend-limiter.ts`): concurrency, requests and tokens per minute per backend, and `Retry-After`.
- **Retries** (`runtime/model-call.ts`): one policy for rate limits, server and network errors and invalid answers. An authentication, quota or unknown-model error marks the backend faulted: its agents pause until you resume it.
- **Budgets** (`runtime/budget-service.ts`): every call is metered. A project or worker over budget pauses the project; the daily cap stops all turns until the next day.

### Context

A worker keeps a conversation per project or task thread. A prompt is the system prompt and tools (a stable prefix, for provider caching), a rolling summary of older messages, the recent ones, a short note on other threads and the new input. Summaries are made in the background.

## Project lifecycle

States are explicit tables in `core/lifecycle/`; a transition the table does not allow is refused (HTTP 409).

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> analyzing: submit
  analyzing --> proposed: analyzed
  proposed --> analyzing: reevaluate
  proposed --> staffing: approve_team, to_job
  staffing --> planning: team_ready
  planning --> awaiting_plan_approval: plan_submitted
  awaiting_plan_approval --> planning: reject_plan
  awaiting_plan_approval --> executing: approve_plan
  executing --> completed: complete
  completed --> archived: archive
```

Every state from `analyzing` to `executing` can also `pause` (to `paused`, which resumes to where it was), `fail` or be `cancel`led. Teams go `proposed → approved → active → disbanded`. Workers go `hired → idle ⇄ working`, with `waiting` (for a reply or a slot), `paused` and `terminated`.

```mermaid
sequenceDiagram
  actor You
  participant CEO
  participant PM as Project manager
  participant W as Worker
  You->>CEO: project create
  CEO->>CEO: analyse, write project.md
  CEO-->>You: team proposal
  You->>CEO: approve team
  CEO->>PM: hire, planning kick-off
  CEO->>W: hire
  PM->>CEO: submit_plan
  CEO-->>You: plan to approve
  You->>CEO: approve plan
  CEO->>PM: execution kick-off
  loop until every task is done or cancelled
    PM->>W: task (from the board)
    W->>PM: task_submit
    PM->>PM: accept, or send back
  end
  PM->>CEO: project_complete
  CEO-->>You: notice
```

**Stopping** starts no new turns, interrupts the running ones, waits up to `shutdown.timeout_seconds` and closes the stores. The next start rebuilds the workers of active projects from `office.db`, each on the template version it was hired with. **After a crash** (the office was marked running and never marked stopped), projects at work are paused with a notice, and nothing is analysed again.

**Stalls**: if a project in planning or execution does nothing for `stall.minutes`, its manager is asked once, then you get a notice.

## Worker communication

```mermaid
sequenceDiagram
  participant A as Worker A
  participant Store as messages
  participant B as Worker B or PM
  A->>Store: ask_worker (request)
  Note over A: turn ends; the task is parked (waiting)
  Store->>B: its next turn
  B->>Store: respond
  Store->>A: next turn: the task and the reply together
  Note over Store: no reply within reply_timeout_seconds wakes A with a timeout notice
```

Nobody blocks on anybody, so two agents asking each other cannot deadlock. `notify_worker` informs without expecting an answer. Questions for you (`ask_user`, `escalate`) land in your inbox; your reply comes back to the asker.

## Tools and isolation

A worker gets the tools its position lists, plus the messaging tools and those of its role (task and manager tools). Nothing else is built or described to the model. What this protects against, and what not, is in [the threat model](docs/threat-model.md).

- **Files** go through `core/fs-guard.ts`: inside the project folder only, no escaping symlinks or hard links, forbidden paths (`.git`, `.env*`, `project.md`, `project.json`, project templates, `checks.yaml` and the position's own), extension and size limits.
- **Code and commands** run in a disposable container (or bwrap) that sees only the project folder, with no network by default and resource limits. Without a runner these tools are off; nothing runs on the host.
- **Checks** (`runtime/task-checks.ts`) run in the same sandbox when a worker hands in a task, before the board changes; the board (`runtime/task-board.ts`) decides what a failure means. See [SCHEMAS.md](SCHEMAS.md#checks).
- **Web** requests reach only public addresses, checked and pinned at every redirect.

## Data

Everything lives in `~/.ai-office/`: configuration (`config/`), your templates (`positions/`, `templates/`), logs (`log/`), the CLI's token (`credentials`) and one database, `office.db` (libSQL, WAL mode, numbered migrations). A running daemon holds a lock on `daemon.lock` there, so that only one runs on a home folder.

| Tables | Holds |
|---|---|
| `projects`, `teams`, `team_slots`, `staff_requests` | Projects, proposals and staffing |
| `workers`, `template_versions` | Workers and the templates they were hired with |
| `messages`, `waits`, `inbox`, `questions` | Communication and queues |
| `tasks` | The task board |
| `conversations`, `conversation_summaries` | Worker history |
| `usage` | Every metered model call |
| `events` | The audit log |
| `doc_files`, `doc_chunks` | The wiki index: sections with `F32_BLOB` embeddings, compared one by one |
| `api_tokens` | Hashes of access tokens |
| `office_state` | Facts about the office, such as whether it stopped cleanly |

Each project folder has `.ai-office/`: `project.md` (description, plan, board and answers, written by the office through one document module), `project.json`, workers' notes and project templates. The wiki index holds nothing that can't be rebuilt from the files.

## Events

Every meaningful change is one event, appended to `events` with a hash chain: each row's hash covers the one before, so `ai-office events verify` finds an edit or removal. The same events feed the audit log, `office watch`, the SSE and WebSocket streams and parts of the runtime (the scheduler wakes on them). The types and their data are in the [event catalogue](docs/events.md).

## API

REST under `/api/v1`, declared route by route (`api/routes/`): each names its scope and the Zod schemas of what it takes and returns. `packages/contract/openapi.json`, the [API reference](docs/api.md) and the client the CLI uses are generated from those declarations. See the [README](README.md#authentication) for authentication and [running the office on another machine](docs/deployment.md) for remote use.

Event streams read the log from each client's own position, so a resumed stream loses and repeats nothing.

## Testing

Unit and integration tests, end-to-end scenarios against a scripted model backend, security sweeps and a manual smoke test: see [docs/testing.md](docs/testing.md).
