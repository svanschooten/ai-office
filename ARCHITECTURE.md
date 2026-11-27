# AI.Office Technical Architecture

## System Overview

AI.Office is a TypeScript-based hierarchical multi-agent orchestration system built on top of Mastra. It uses a CEO-driven governance model where the CEO agent manages teams of workers spawned from position templates.

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────────────────┐
│                              CLI LAYER                                   │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────────┐   │
│  │  Command    │  │   Status    │  │   Project      │  │  Configuration  │   │
│  │  Router     │  │   Display   │  │   Manager   │  │   Commands      │   │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └────────┬────────┘   │
│         └─────────────────┴─────────────────┴─────────────────┘        │
│                                    │                                     │
└────────────────────────────────────┼─────────────────────────────────────┘
│
┌────────────────────────────────────┼─────────────────────────────────────┐
│                         ORCHESTRATION LAYER                            │
│                                    │                                     │
│  ┌─────────────────────────────────▼─────────────────────────────────┐   │
│  │                         CEO AGENT                                  │   │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────────┐   │   │
│  │  │   Project       │  │   Team       │  │   Communication        │   │   │
│  │  │   Analyzer   │  │   Manager    │  │   Hub                  │   │   │
│  │  └──────────────┘  └──────────────┘  └──────────────────────────┘   │   │
│  │                                                                    │   │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────────┐   │   │
│  │  │   Plan       │  │   Worker     │  │   Approval               │   │   │
│  │  │   Validator  │  │   Spawner    │  │   Coordinator            │   │   │
│  │  └──────────────┘  └──────────────┘  └──────────────────────────┘   │   │
│  └───────────────────────────────────────────────────────────────────┘   │
│                                    │                                     │
│  ┌─────────────────────────────────▼─────────────────────────────────┐   │
│  │                      TEAM REGISTRY                                 │   │
│  │         (Manages active teams and their lifecycle)                 │   │
│  └───────────────────────────────────────────────────────────────────┘   │
│                                    │                                     │
└────────────────────────────────────┼─────────────────────────────────────┘
│
┌────────────────────────────────────┼─────────────────────────────────────┐
│                         WORKER LAYER                                     │
│                                    │                                     │
│  ┌─────────────────────────────────▼─────────────────────────────────┐   │
│  │                     WORKER INSTANCES                               │   │
│  │                                                                    │   │
│  │  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌───────────┐ │   │
│  │  │   Alice     │  │    Bob      │  │   Carol     │  │    Dave   │ │   │
│  │  │  (Coder)    │  │  (Designer) │  │  (Tester)   │  │(Researcher│ │   │
│  │  │             │  │             │  │             │  │           │ │   │
│  │  │ ┌─────────┐ │  │ ┌─────────┐ │  │ ┌─────────┐ │  │ ┌─────────┐ │ │   │
│  │  │ │  Mastra │ │  │ │  Mastra │ │  │ │  Mastra │ │  │ │  Mastra │ │ │   │
│  │  │ │  Agent  │ │  │ │  Agent  │ │  │ │  Agent  │ │  │ │  Agent  │ │ │   │
│  │  │ └────┬────┘ │  │ └────┬────┘ │  │ └────┬────┘ │  │ └────┬────┘ │ │   │
│  │  └──────┼──────┘  └──────┼──────┘  └──────┼──────┘  └──────┼──────┘ │   │
│  │         │                │                │                │        │   │
│  │  ┌──────▼──────┐  ┌──────▼──────┐  ┌──────▼──────┐  ┌──────▼──────┐ │   │
│  │  │   Turso     │  │   Turso     │  │   Turso     │  │   Turso     │ │   │
│  │  │   Memory    │  │   Memory    │  │   Memory    │  │   Memory    │ │   │
│  │  │   DB        │  │   DB        │  │   DB        │  │   DB        │ │   │
│  │  └─────────────┘  └─────────────┘  └─────────────┘  └─────────────┘ │   │
│  │                                                                    │   │
│  └───────────────────────────────────────────────────────────────────┘   │
│                                    │                                     │
└────────────────────────────────────┼─────────────────────────────────────┘
│
┌────────────────────────────────────┼─────────────────────────────────────┐
│                         DATA LAYER                                       │
│                                    │                                     │
│  ┌─────────────────────────────────▼─────────────────────────────────┐   │
│  │                     EVENT LOG                                      │   │
│  │  ┌──────────────┐  ┌──────────────┐  ┌──────────────────────────┐   │   │
│  │  │   Git-like   │  │   SQLite     │  │   File System          │   │   │
│  │  │   Append     │  │   Storage    │  │   Workspace            │   │   │
│  │  │   Only Log   │  │              │  │   Sandbox              │   │   │
│  │  └──────────────┘  └──────────────┘  └──────────────────────────┘   │   │
│  └───────────────────────────────────────────────────────────────────┘   │
│                                    │                                     │
└────────────────────────────────────┼─────────────────────────────────────┘
│
┌────────────────────────────────────┼─────────────────────────────────────┐
│                      EXTERNAL SERVICES                                   │
│                                    │                                     │
│  ┌─────────────────────────────────▼─────────────────────────────────┐   │
│  │                     LLM BACKENDS                                   │   │
│  │  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌──────────────────┐   │   │
│  │  │  Ollama  │  │  OpenAI  │  │ Anthropic│  │ OpenAI-Compatible│   │   │
│  │  │ (Local)  │  │  (Cloud) │  │ (Cloud)  │  │    (vLLM, etc)   │   │   │
│  │  └──────────┘  └──────────┘  └──────────┘  └──────────────────┘   │   │
│  └───────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────┘
```

## Component Details

### 1. CLI Layer

**Responsibility:** User interface, command parsing, output formatting, and daemon management.

**Key Components:**
- `CommandRouter`: Parses CLI arguments using Commander.js
- `ApiClient`: generated from `openapi.json` (`npm run generate:openapi`); communicates with the background `DaemonServer` over its HTTP API (paths organized by resource: `/office/`, `/projects/`, `/workers/`, etc.)
- `StatusDisplay`: Renders worker states, team progress, and the user inbox
- `ProjectManager`: Handles project submission and approval workflows
- `ConfigurationCommands`: Backend and position management

**Architecture:**
The CLI operates in a Client-Server model:
- **CLI Client:** The short-lived script executed by the user. It translates commands into HTTP requests.
- **Daemon Server:** A persistent background process that hosts the `CEOAgent`. It ensures state is maintained even when the CLI exits.

**Data Flow:**
```
User Input → CommandRouter → ApiClient → DaemonServer (CEOAgent)
                                               ↓
User Feedback ← StatusDisplay ← ApiClient ← DaemonServer
```

### 2. Orchestration Layer

#### 2.1 CEO Agent

**Responsibility:** Central governance, team management, user communication

**Sub-components:**

| Component | Responsibility |
|-----------|--------------|
| ProjectAnalyzer | Breaks down high-level projects, identifies required skills |
| TeamManager | Designs teams, proposes compositions, manages lifecycle |
| CommunicationHub | Relays updates, aggregates inbox items (questions, approvals, resumption requests), reports to user |
| PlanValidator | Reviews team-created plans for feasibility and completeness |
| WorkerSpawner | Creates worker instances from position templates |
| ApprovalCoordinator | Manages approval gates, tracks user decisions |

**State Machine:**
```
IDLE → ANALYZING_PROJECT → DESIGNING_TEAM → AWAITING_TEAM_APPROVAL
↓ (approved)
ASSEMBLING_TEAM → CREATING_PLAN
↓
AWAITING_PLAN_APPROVAL
↓ (approved)
COORDINATING_EXECUTION
↓
COMPLETED/TERMINATED
```

#### 2.2 Team Registry

**Responsibility:** Tracks active teams, their members, and execution state

**Data Structure:**
```typescript
interface TeamRegistry {
  teams: Map<TeamId, Team>;
  workerToTeam: Map<WorkerId, TeamId>;
  
  createTeam(project: string, composition: Position[]): Team;
  addWorker(teamId: TeamId, worker: Worker): void;
  removeWorker(teamId: TeamId, workerId: WorkerId): void;
  terminateTeam(teamId: TeamId): void;
}
```

### 3. Worker Layer

#### 3.1 Worker Instance

**Responsibility:** Execute assigned projects, maintain context, communicate

**Architecture:**
```
┌─────────────────────────────────────┐
│         Worker Instance             │
│  ┌───────────────────────────────┐  │
│  │      Mastra Agent             │  │
│  │  ┌───────────────────────┐  │  │
│  │  │    System Prompt        │  │  │
│  │  │  (Position + Vars)    │  │  │
│  │  └───────────────────────┘  │  │
│  │  ┌───────────────────────┐  │  │
│  │  │    Tool Registry        │  │  │
│  │  │  - read_file            │  │  │
│  │  │  - write_file           │  │  │
│  │  │  - execute_code         │  │  │
│  │  │  - ask_user             │  │  │
│  │  │  - ask_worker           │  │  │
│  │  └───────────────────────┘  │  │
│  └───────────────────────────────┘  │
│  ┌───────────────────────────────┐  │
│  │      State Manager            │  │
│  │  - currentProject                │  │
│  │  - status                     │  │
│  │  - question (if waiting)      │  │
│  └───────────────────────────────┘  │
└─────────────────────────────────────┘
           │
           ▼
┌─────────────────────────────────────┐
│      Turso/libSQL Database          │
│  ┌───────────────────────────────┐  │
│  │  conversations table          │  │
│  │  - message history            │  │
│  │  - vector embeddings          │  │
│  ├───────────────────────────────┤  │
│  │  projects table                  │  │
│  │  - todo queue                 │  │
│  │  - execution state            │  │
│  ├───────────────────────────────┤  │
│  │  memories table               │  │
│  │  - long-term context          │  │
│  │  - RAG searchable             │  │
│  ├───────────────────────────────┤  │
│  │  artifacts table              │  │
│  │  - generated files metadata   │  │
│  └───────────────────────────────┘  │
└─────────────────────────────────────┘
```

#### 3.2 Worker State Machine

```
┌─────────┐    assign project     ┌───────────┐
│  IDLE   │ ─────────────────→ │ PLANNING  │
└─────────┘                    └─────┬─────┘
                                   │
                    plan complete  │
                                   ▼
┌──────────┐   approval needed  ┌───────────────┐
│ EXECUTING│ ←───────────────── │ AWAITING_     │
└────┬─────┘                    │ APPROVAL      │
     │                          └───────────────┘
     │ execute step
     ▼
┌──────────┐   question    ┌───────────────┐
│ AWAITING │ ←──────────── │ AWAITING_     │
│ WORKER   │               │ INPUT         │
└────┬─────┘               └───────────────┘
     │
     │ response received
     ▼
┌──────────┐
│ COMPLETED│
└──────────┘
```

### 4. Data Layer

#### 4.1 Event Log

**Purpose:** Tamper-evident audit trail of all office activities, and the
source for `office watch` and the API stream.

Every meaningful state change is one row in the `events` table of
`office.db` (migration 002):

```sql
CREATE TABLE events (
  seq INTEGER PRIMARY KEY,   -- gap-free, assigned in commit order
  ts TEXT NOT NULL,
  type TEXT NOT NULL,        -- e.g. project.created, turn.finished
  actor TEXT NOT NULL,       -- user, ceo, system, api or worker:<id>
  project_id TEXT,
  worker_id TEXT,
  data TEXT NOT NULL,        -- JSON
  prev_hash TEXT NOT NULL,   -- the previous row's hash (64 zeros for seq 1)
  hash TEXT NOT NULL         -- sha256(prev_hash || canonical(event))
);
```

`canonical(event)` is JSON with sorted keys over `seq`, `ts`, `type`,
`actor`, `project_id`, `worker_id` and `data`, so editing, reordering or
removing a row breaks the chain. Truncating the newest rows can't be seen
from the log alone; compare the `head` hash that `events verify` prints with
one you kept.

- **Catalogue:** `src/core/events.ts` types every event:
  `project.*`, `team.*`, `worker.*`, `message.sent|delivered|failed`,
  `turn.started|finished`, `llm.call`, `tool.call`, `budget.*`,
  `position.updated`, `config.updated` and `api.mutation`.
- **EventBus** (`src/runtime/event-bus.ts`): commits the event to the
  database first, then notifies in-process subscribers.
- **CLI:** `ai-office events verify` checks the chain;
  `ai-office events export --format jsonl|yaml` exports it (filters:
  `--after`, `--type`, `--project`).
- **Retention:** events are kept forever. `logging.retention_days` applies
  to log files only.

#### 4.2 Office Database

All state lives in `~/.ai-office/office.db` (libSQL, WAL mode; see
ADR-017). The schema is defined by numbered migrations in
`src/store/migrations/`, applied at startup and tracked with
`PRAGMA user_version`. Each table has a repository in
`src/store/repositories/`:

| Table | Holds |
|---|---|
| `projects` | Every project field, plus the CEO's analysis |
| `teams`, `team_slots` | Team proposals, their state and position slots |
| `workers` | Worker config and current state |
| `conversations` | Conversation history per worker and thread |
| `agent_queue` | The CEO's and each worker's work queue |
| `inbox` | The user's and each worker's inbox |
| `questions` | Questions for the user (until ticket 023) |
| `doc_files`, `doc_chunks` | Markdown sections of project documents with `F32_BLOB` embeddings and a libSQL vector index |

#### 4.3 Workspace Sandbox

**Structure:**
```
~/.ai-office/workspaces/
├── alice-1/                    # Worker's sandbox
│   ├── workspace/              # Working directory (tools operate here)
│   │   ├── src/
│   │   ├── tests/
│   │   └── README.md
│   ├── temp/                   # Temporary files
│   ├── scratch/                # Scratch space
│   └── exports/                # Files marked for export
└── shared/                     # Shared across workers (read-only)
    └── templates/
```

**Sandbox Rules:**
- Workers can only read/write within their workspace/
- Forbidden paths checked against regex list
- File size limits enforced
- Executable allowlist checked before code execution

### 5. External Services

#### 5.1 Backend Abstraction

**Interface:**
```typescript
interface LLMBackend {
  id: string;
  type: 'ollama' | 'openai' | 'anthropic' | 'openai-compatible';
  
  // Model discovery
  listModels(): Promise<Model[]>;
  
  // Chat completion
  complete(request: ChatRequest): Promise<ChatResponse>;
  
  // Streaming
  stream(request: ChatRequest): AsyncIterable<ChatChunk>;
  
  // Health check
  health(): Promise<boolean>;
}

interface Model {
  id: string;
  name: string;
  contextWindow: number;
  capabilities: string[];
}
```

**Provider Implementations:**

| Provider | Discovery Method | Authentication |
|----------|---------------|----------------|
| Ollama | `GET /api/tags` | None (local) |
| OpenAI | `GET /v1/models` | Bearer token |
| Anthropic | Static list | Bearer token |
| vLLM | `GET /v1/models` | Bearer token |

## Data Flows

### Flow 1: Project Submission to Execution

```
1. User: ai-office project create "Build weather app"
   │
   ▼
2. CLI Layer → CEO.ProjectAnalyzer
   │
   ▼
3. CEO analyzes: requires [coder, designer]
   │
   ▼
4. CEO.TeamManager proposes team
   │   - Alice (coder)
   │   - Bob (designer)
   │
   ▼
5. Event: team_proposed → Event Log
   │
   ▼
6. CLI displays proposal, awaits approval
   │
   ▼
7. User: ai-office approve team-123
   │
   ▼
8. CEO.WorkerSpawner creates instances
   │   - Spawns Alice from coder position
   │   - Spawns Bob from designer position
   │   - Creates Turso DBs
   │   - Creates workspaces
   │
   ▼
9. Events: worker_spawned × 2 → Event Log
   │
   ▼
10. CEO facilitates plan creation
    │   - Alice: "I'll build the API client"
    │   - Bob: "I'll design the UI"
    │
    ▼
11. Event: plan_created → Event Log
    │
    ▼
12. CLI displays plan, awaits approval
    │
    ▼
13. User: ai-office approve plan-456
    │
    ▼
14. Event: plan_approved → Event Log
    │
    ▼
15. CEO assigns phase 1 to Alice
    │
    ▼
16. Alice executes (Mastra agent with tools)
    │
    ▼
17. Event: phase_completed → Event Log
    │
    ▼
18. CEO assigns phase 2 to Bob
    │
    ▼
19. Bob asks question: "What color scheme?"
    │
    ▼
20. Event: question_asked → Event Log
    │
    ▼
21. CLI shows: "Bob is waiting for input"
    │
    ▼
22. User: ai-office answer bob "Use blue and white"
    │
    ▼
23. Event: question_answered → Event Log
    │
    ▼
24. Bob continues execution...
```

### Flow 2: Worker-to-Worker Communication

```
Alice (coder) needs icon from Bob (designer)
   │
   ▼
1. Alice uses ask_worker in a turn
   │   target: bob (a position picks its least busy holder)
   │   request: "Create 64x64 sun icon"
   │
   ▼
2. The request is stored for Bob (message.sent). Alice's turn ends: her
   │   task is parked (`waiting`), a wait and a timeout message are stored,
   │   and Alice is `waiting` with the reason `reply`
   │
   ▼
3. Bob's next turn takes the request as a task; his answer is sent as the
   │   reply (reply_to = the request)
   │
   ▼
4. The reply wakes Alice: her task is queued again, and her next turn has
   │   the task plus the reply (quoting her question) in the mail digest
   │
   ▼
5. No reply within turns.reply_timeout_seconds: the timeout message wakes
      Alice instead, with the task, so she decides what to do
```

Waits are stored, so they survive a restart; a parked task whose wait is
gone is queued again when the worker starts, and a terminated worker's waits
are dropped. Delivery is at least once: a failed turn runs again, and its
input says it is a retry, since what it did before failing is not undone.
An agent that handles several messages in a turn (the CEO) reports the ones
that failed on their own, so the rest of the turn is not repeated.

### Flow 3: Stop, Crash and Restart

The office records in `office_state` that it is running, and clears that on a clean stop. A stop drains the scheduler (no new turns; running ones are interrupted and their messages released), unloads the workers without changing their state, then closes the API and the database.

At the next start, turn runners put leased messages back in the queue. If the office was still marked as running, projects that were staffing, planning or executing are paused (`pause_reason = recovered_after_crash`) with an inbox item. Workers of projects still at work are rebuilt from the `workers` table with their pinned template versions; a paused project gets its workers on `resume`, which also finishes a team assembly that was cut short.

## Scheduling and Capacity

One `Scheduler` (`runtime/scheduler.ts`) decides which agent runs a turn next;
agents have no loops or timers of their own. It looks again when a message is
sent, a turn finishes, a backend slot comes free or a project or worker changes
state, and keeps one timer for the next retry, lease, rate limit or idle
timeout.

An agent gets a turn when it has claimable messages, no turn running, is not
paused, its project may run (active, and holding one of the
`max_concurrent_teams` slots) and its backend has room. Projects take turns
round-robin; within a project the highest priority goes first. A project that
waits for the user to approve its plan gives its team slot up to a queued
project with work.

`BackendLimiter` (`runtime/backend-limiter.ts`) enforces each backend's
`max_concurrent`, `rpm` and `tpm`, and follows `Retry-After` and rate-limit
headers. A turn holds one slot, which only that turn's model calls use; every
model call, including background summaries, goes through the limiter, and
each step of an agent loop waits for the rate limits as its own request. A
worker with work but no slot is
`waiting` with reason `capacity`.

## Model Call Errors

Every model call goes through `BaseAgent.callModel`, which runs
`runtime/model-call.ts`. Errors are classified (`runtime/model-errors.ts`):

| Kind | Examples | Handling |
|------|----------|----------|
| `rate_limited` | 429 | Retried after `Retry-After` (kept by the limiter) or backoff |
| `transient` | 5xx, network, timeout | Retried with exponential backoff and jitter |
| `invalid_output` | structured answer fails validation | Asked again with the problem, at most twice |
| `fatal` | auth, quota, model not found, context too long | No retry |

A call is not repeated once a tool ran in it; the turn runner retries the
messages instead. A fatal backend error (auth, quota, model) marks the backend
in `BackendFaults`: its agents are paused, their messages stay queued without
losing an attempt, and the user gets one notice (not repeated after a
restart, only after the backend was resumed and failed again). A worker whose
prompt is too long tries once more with a shorter one (a quarter of the
history, shorter entries) before the message fails. Mastra's own retry
processor is switched off.

## Usage and Budgets

`callModel` writes one `usage` row per call (backend, model, worker, project,
turn, steps, input/output/cached tokens, duration, estimated cost).
`BudgetService` (`runtime/budget-service.ts`) then checks the project's and the
worker's limits: at `warn_at` it warns, at the limit it pauses the project
(reason `budget`) and tells the user. This happens between calls; inside an
agent loop `stopWhen` ends the loop at the turn's step or token ceiling or when
a budget is used up. A turn cut short by a budget is not finished: its
messages go back to the queue (no attempt counted, marked `interrupted` so the
next turn checks what was done) and wait until the budget is raised. A daily
cap holds every turn back in the scheduler. A cost budget can't count calls to
a model without `pricing`; the user is told once.

## Interrupts

| Level | Examples | Handling |
|-------|----------|----------|
| Control | pause, terminate, project paused or out of budget | The runtime aborts the turn's `AbortSignal` (model calls and tools) and changes state; the model never sees it |
| Urgent | the user's answer, a direct message, a high-priority note from the CEO | Put into the running turn at the next step (`prepareStep`), at most `turns.max_urgent_per_turn` |
| Normal | everything else | The next turn's mail digest |

An interrupted turn puts its input back without counting an attempt; the next
turn is told to check what was already done. That holds also when the stop
comes just as a model call returns, and when a worker is paused after the
scheduler chose its turn but before the turn began. Tools get the signal: a
sandboxed program is killed and its container removed. File writes are never
cut short. Urgent input that arrives in the last step gets one more call, but
a turn's step and token ceilings count over all of its calls: at a ceiling the
input waits for the next turn.

## Project Managers

Teams are shaped in `src/agents/ceo/team.ts`: the office puts the manager slots first in every proposal and checks them at approval. The first manager is the lead and gets the kick-offs; the others own workstreams, stored on the team. `pm:<project>` resolves to the sender's workstream manager, else the lead.

The manager's tools post messages (reports to the CEO, escalations to the user) or call `Oversight` (`src/agents/ceo/oversight.ts`) to propose staff or complete the project. A manager that is terminated, or whose task message goes dead, pauses the project (`pause_reason = project_manager`) and creates a replacement proposal in `staff_requests`. Plain workers' requests to the CEO are sent back to their manager: the CEO never manages a project.

## Templates and Reload

`TemplateRegistry` (`src/config/template-registry.ts`) merges the packaged, user and project position folders, watches them and keeps the last valid version of every file. A template's version is a hash of its content; hired workers store theirs, and `template_versions` keeps the content, so a restart or an edit changes nothing until `worker reload`. `ConfigReloader` (`src/runtime/config-reload.ts`) swaps in changed `config.yaml` and `backends.yaml` and pushes them into the scheduler, limiters, budgets and agents.

## Task Board

Tasks are rows in `tasks` (`src/runtime/task-board.ts`). Every change runs one at a time and then does the mechanical work: readiness from dependencies, sending a `task` lane message to the owner of a ready task, and rendering the board into `project.md`. Agents reach it through role-granted tools; the API reads it. `StallMonitor` (`src/runtime/stall-monitor.ts`) pings the manager once, then notifies the user once, per stall.

## Team Proposals

A proposal is a list of slots stored with the team (`teams.proposal`). `src/agents/ceo/proposals.ts` makes them from the analysis, applies the user's operations to a copy and checks the result; approval validates the slots again against the current templates and hires one worker per slot, which records its `slot_id`.

## Wiki Index

`SyncEngine` watches a project and splits each markdown file by heading (`doc-chunker.ts`, with a size cap and overlap). `doc_chunks` keeps the sections and vectors, scoped by project root; unchanged sections keep their vectors. Search compares a project's sections one by one up to 5000 of them, and uses the (approximate) libSQL vector index beyond that. Embeddings are computed in a worker thread (`embedding-worker.ts`).

## Message Templates

`MessageTemplates` (`src/config/message-templates.ts`) layers the packaged `templates/messages/` and the user's folder, watches the latter and checks that each office message shows its required fields. Positions override by name. Tools render the markdown and store the fields in the message's `metadata.fields`.

## Module Structure

The source is split into layers. A layer only imports from the layers listed
before it; the ESLint `no-restricted-imports` rule in `eslint.config.mjs`
enforces this.

```
src/
├── core/        # Types, errors, logger, paths, message bus, service interfaces,
│                # tool catalog and the file-system guard. Imports nothing.
├── config/      # Zod schemas, YAML loading, OfficeConfig, BackendsStore,
│                # PositionCatalog and the bundled-defaults locator.
├── store/       # Office, worker and project databases, vector store.
├── runtime/     # Execution sandbox, model resolver, backend discovery,
│                # embeddings, turn runner, scheduler, backend limiter and
│                # project sync engine.
├── tools/       # Tool registry, validation, web guard and the built-in tools.
├── agents/      # BaseAgent, CEO (incl. project manager and planning),
│                # workers and the Office state holder.
├── api/         # Express server, guards, resources and the HTTP client.
├── cli/         # Commander CLI.
├── composition.ts  # createOffice(config): builds everything, returns { start, stop }
├── daemon.ts       # Daemon process: PID file and signals around createOffice
└── server.ts       # Daemon entry point: loadOfficeConfig() → new Daemon().start()
```

`tools/` sits before `agents/` because agents build their tools.

### Configuration and composition

- `loadOfficeConfig()` resolves one home folder (`AI_OFFICE_HOME`, default
  `~/.ai-office`), copies the bundled `config/` and `positions/` there on first
  run, then reads `config.yaml`, `backends.yaml`, `ceo.yaml` and the position
  templates once. Runtime code never reads the repository's `config/`.
- `createOffice(config)` creates the stores, message bus, model resolver,
  embeddings, Office, CEO and API server, and passes each its dependencies.
  There are no singletons: tests build their own instances.
- The API depends on the `ProjectService`, `InboxService` and `HiringService`
  interfaces in `core/services.ts`, not on the CEO class.

## Technology Stack

| Component | Technology | Reason |
|-----------|-----------|--------|
| Language | TypeScript | Type safety, Mastra compatibility |
| Agent Framework | Mastra | Native TypeScript, Turso support, tools |
| Database | libSQL (one office.db) | Embedded, WAL, native vector search |
| CLI Framework | Commander.js | Industry standard, plugin-friendly |
| Validation | Zod | Runtime type checking, great errors |
| Message Bus | Custom Implementation | Direct addressing, position-based routing, durable inboxes |
| Process Manager | PM2 or native | Daemon mode, auto-restart |
| Testing | Vitest | Fast, native TS support |

## Scaling Considerations

**Single-User Limits:**
- Max 5 concurrent teams
- Max 5 workers per team
- Max 25 total workers
- CEO always counts as 1

**Resource Management:**
- Workers auto-pause after idle timeout (configurable)
- Turso DBs compressed/archived after team completion
- Event log rotation (keep 30 days by default)

**Future Extensions:**
- WebSocket server for GUI real-time updates
- HTTP API for remote CLI access
- Plugin system for custom tools
- Multi-user with authentication (future scope)
