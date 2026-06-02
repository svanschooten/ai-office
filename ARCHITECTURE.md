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
- `DaemonClient`: Communicates with the background `DaemonServer` via an Express-based HTTP API (paths organized by resource: `/office/`, `/projects/`, `/teams/`, `/workers/`, etc.)
- `StatusDisplay`: Renders worker states, team progress, and the user inbox
- `ProjectManager`: Handles project submission and approval workflows
- `ConfigurationCommands`: Backend and position management

**Architecture:**
The CLI operates in a Client-Server model:
- **CLI Client:** The short-lived script executed by the user. It translates commands into HTTP requests.
- **Daemon Server:** A persistent background process that hosts the `CEOAgent`. It ensures state is maintained even when the CLI exits.

**Data Flow:**
```
User Input → CommandRouter → DaemonClient → DaemonServer (CEOAgent)
                                               ↓
User Feedback ← StatusDisplay ← DaemonClient ← DaemonServer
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

**Purpose:** Tamper-evident audit trail of all office activities

**Implementation Options:**

**Option A: Git-based**
```
~/.ai-office/events/
├── .git/                    # Git repository
├── 2026/
│   ├── 05/
│   │   ├── 20/
│   │   │   ├── 10-00-00-team-created.json
│   │   │   ├── 10-05-00-worker-spawned.json
│   │   │   └── 10-10-00-plan-approved.json
```

**Option B: SQLite with hash chaining**
```sql
CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
  type TEXT NOT NULL,
  data JSON NOT NULL,
  previous_hash TEXT,
  hash TEXT GENERATED ALWAYS AS (hash_function(...)) STORED
);
```

**Event Types:**
- `project_created`: User submits project to CEO
- `team_proposed`: CEO proposes team composition
- `team_approved`: User approves team
- `worker_spawned`: Worker instance created
- `plan_created`: Team generates execution plan
- `plan_approved`: User approves plan
- `phase_started`: Execution phase begins
- `phase_completed`: Phase finished successfully
- `question_asked`: Worker needs user input
- `question_answered`: User provides answer
- `worker_terminated`: Worker instance ended

#### 4.2 Per-Worker Turso Database

**Schema:**
```sql
-- Conversations with vector search
CREATE TABLE conversations (
  id INTEGER PRIMARY KEY,
  role TEXT CHECK (role IN ('system', 'user', 'assistant', 'tool')),
  content TEXT,
  embedding F32_BLOB(1536),  -- For semantic search
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Project queue
CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  description TEXT,
  status TEXT CHECK (status IN ('pending', 'executing', 'completed', 'blocked')),
  priority INTEGER DEFAULT 0,
  created_at DATETIME,
  started_at DATETIME,
  completed_at DATETIME
);

-- Long-term memories (RAG)
CREATE TABLE memories (
  id INTEGER PRIMARY KEY,
  content TEXT,
  embedding F32_BLOB(1536),
  category TEXT,  -- 'skill', 'project', 'preference', etc.
  created_at DATETIME
);

-- Worker state (for recovery)
CREATE TABLE worker_state (
  key TEXT PRIMARY KEY,
  value JSON,
  updated_at DATETIME
);
```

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
1. Alice uses ask_worker tool
   │   target: bob
   │   request: "Create 64x64 sun icon"
   │   blocking: true
   │
   ▼
2. Event: worker_request_sent → Event Log
   │
   ▼
3. CEO routes to Bob
   │
   ▼
4. Bob receives request, adds to project queue
   │
   ▼
5. Bob's status: awaiting_worker_request
   │
   ▼
6. Bob generates icon, saves to workspace
   │
   ▼
7. Bob sends response with file path
   │
   ▼
8. Event: worker_response_sent → Event Log
   │
   ▼
9. CEO routes to Alice
   │
   ▼
10. Alice receives response, continues execution
```

### Flow 3: Crash Recovery

```
Orchestrator crashes mid-execution
   │
   ▼
1. User restarts: ai-office start
   │
   ▼
2. System reads Event Log
   │
   ▼
3. System reads all Worker States from Turso
   │
   ▼
4. For each worker:
   │   - If executing → mark as error (was interrupted)
   │   - If awaiting_* → restore waiting state
   │   - If idle → remain idle
   │
   ▼
5. CEO assesses: "Team X was executing phase 2"
   │
   ▼
6. CEO asks user: "Resume from checkpoint or restart phase?"
   │
   ▼
7. User decides, execution continues
```

## Module Structure

```
src/
├── cli/                          # CLI Layer
│   ├── commands/                 # Command implementations
│   │   ├── project.ts
│   │   ├── worker.ts
│   │   ├── team.ts
│   │   ├── ceo.ts
│   │   ├── backend.ts
│   │   └── config.ts
│   ├── display/                  # Output formatting
│   │   ├── status-table.ts
│   │   ├── event-stream.ts
│   │   └── colors.ts
│   └── index.ts                  # Entry point
│
├── daemon/                       # Daemon Layer
│   ├── resources/                # Resource-based HTTP routes (Express)
│   │   ├── OfficeResource.ts     # /office/*
│   │   ├── CeoResource.ts        # /ceo/*
│   │   ├── ProjectResource.ts     # /projects/*
│   │   ├── InboxResource.ts       # /inbox/*
│   │   ├── TeamResource.ts        # /teams/*
│   │   └── WorkerResource.ts      # /workers/*
│   ├── http-server.ts            # Express server setup
│   ├── daemon.ts                 # Main daemon logic
│   ├── client.ts                 # HTTP client for CLI
│   └── server.ts                 # Daemon entry point
│
├── orchestration/                # Orchestration Layer
│   ├── ceo/                      # CEO Agent
│   │   ├── agent.ts              # Mastra agent setup
│   │   ├── project-analyzer.ts
│   │   ├── team-manager.ts
│   │   ├── plan-validator.ts
│   │   ├── worker-spawner.ts
│   │   └── communication-hub.ts
│   ├── team/
│   │   ├── registry.ts
│   │   ├── lifecycle.ts
│   │   └── plan.ts
│   └── approval/
│       ├── coordinator.ts
│       └── store.ts
│
├── worker/                       # Worker Layer
│   ├── instance.ts               # Worker class
│   ├── state-machine.ts
│   ├── spawner.ts
│   ├── terminator.ts
│   └── tools/                    # Tool implementations
│       ├── file-operations.ts
│       ├── code-execution.ts
│       ├── web-tools.ts
│       ├── media-generation.ts
│       ├── ask-user.ts
│       └── ask-worker.ts
│
├── data/                         # Data Layer
│   ├── config/
│   │   ├── loader.ts             # YAML loading & validation
│   │   ├── schemas.ts            # Zod schemas
│   │   └── defaults.ts
│   ├── event-log/
│   │   ├── logger.ts
│   │   ├── reader.ts
│   │   └── git-store.ts          # OR sqlite-store.ts
│   ├── database/
│   │   ├── connection.ts         # Turso/libSQL client
│   │   ├── migrations.ts
│   │   └── queries.ts
│   └── workspace/
│       ├── sandbox.ts
│       └── manager.ts
│
├── backend/                      # External Services
│   ├── registry.ts
│   ├── factory.ts
│   ├── types.ts
│   └── providers/
│       ├── ollama.ts
│       ├── openai.ts
│       ├── anthropic.ts
│       └── openai-compatible.ts
│
├── shared/                       # Shared utilities
│   ├── types.ts                  # TypeScript interfaces
│   ├── errors.ts
│   ├── names.ts                  # Name allocator
│   └── message-bus.ts            # Message Bus implementation
│
└── index.ts                      # Public API exports
```

## Technology Stack

| Component | Technology | Reason |
|-----------|-----------|--------|
| Language | TypeScript | Type safety, Mastra compatibility |
| Agent Framework | Mastra | Native TypeScript, Turso support, tools |
| Database | Turso/libSQL | Per-worker isolation, vector search, embedded |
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
