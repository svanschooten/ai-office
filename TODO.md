# AI.Office Development Roadmap

## Phase 0: Foundation (Project Setup)

- [x] Initialize TypeScript project with `npm init` and configure `tsconfig.json`
- [x] Set up project structure: `src/`, `config/`, `docs/`, `.ai-office/` (runtime data)
- [x] Install core dependencies: `@mastra/core`, `@libsql/client`, `zod`, `commander`, `chalk`, `inquirer`
- [x] Configure ESLint and Prettier for code quality
- [x] Set up development script with hot reload (`tsx` or `ts-node-dev`)
- [x] Create `.gitignore` excluding `.ai-office/` and `node_modules/`

## Phase 1: Configuration & Schemas

- [x] Define Zod schemas for all YAML configurations (backends, positions, workers, teams)
- [x] Implement configuration loader with validation and helpful error messages
- [x] Create default `names.txt` with 100 common names
- [x] Implement name allocator (sequential from file, then numerical postfixes)
- [x] Create hardcoded CEO position template with partial system prompt customization
- [x] Create sample position templates: `coder`, `designer`, `researcher`, `writer`, `tester`, `proofreader`, `analyst`, `architect`, `manager`, `hr`, `legal`, `math`, `physicist`, `economist`, `civil-engineer`, `mechanical-engineer`, `marketer`
- [x] Implement backend registry with support for: `ollama`, `openai`, `anthropic`, `openai-compatible` (Schemas and config files implemented)
- [x] Add model discovery for each backend type (list available models)

## Phase 2: Core Data Layer

- [x] Set up Turso/libSQL integration with per-worker database creation
- [x] Design database schemas:
  - [x] Worker state table (status, current project, question if awaiting input)
  - [x] Conversation history with vector embeddings
  - [x] Project queue per worker
  - [x] Event log table (append-only, timestamped, hashed)
- [x] Implement event logging system with structured events
- [x] Create event log export functionality (JSON/YAML)
- [x] Implement state recovery on startup (read all worker states from DB)

## Phase 3: The CEO (Permanent Agent)

- [x] Implement CEO agent with Mastra, fixed core system prompt
- [x] Add partial system prompt customization (user can append, not replace)
- [x] Implement project analysis capability (break down into subprojects, identify skills needed)
- [x] Implement team design logic (map skills to positions, propose team composition)
- [x] Create approval request system for team proposals
- [x] Implement project.md generation and re-evaluation flow
- [x] Implement team assembly (spawn workers from approved positions)
- [x] Implement plan creation coordination (CEO facilitates collaborative planning)
- [x] Add plan approval workflow with phase breakdown and dependency tracking
- [x] Implement CEO communication hub (relays updates, aggregates questions)

## Phase 4: Worker Lifecycle

- [x] Implement worker spawning from position templates
- [x] Add worker initialization (create DB, workspace directory, load config)
- [x] Add root_directory and sandboxing support
- [x] Implement worker state machine: `idle` → `planning` → `awaiting_approval` → `executing` → `completed`
- [x] Add worker status tracking with `awaiting_input` detection
- [x] Implement worker termination (cleanup resources, archive state)
- [x] Implement worker pause/resume functionality (Project level implemented)
- [x] Add worker-to-CEO communication for questions
- [x] Implement direct worker-to-user question bypass (via CEO Inbox)

## Phase 5: Project Execution

- [x] Implement project queue with priority support (via WorkerDatabase)
- [x] Create planning phase where worker generates checkpointed execution plan
- [ ] Add HITL approval gates between checkpoints (if not in brave mode)
- [x] Implement tool system integration with Mastra tools:
  - [x] File operations (read/write/list in project sandbox)
  - [x] Project vector db searching (via search_wiki tool)
  - [x] Code execution (sandboxed, allowlist-based)
  - [x] Shell command execution (allowlist-based)
  - [x] Web search and browsing (general)
  - [ ] Media generation (if configured)
  - [x] Worker-to-worker communication
  - [x] User question tool
  - [x] Project document management tool
- [x] Add execution tracing and logging (via Logger and event_log)

## Phase 6: CLI Interface (MVP)

- [x] Implement CLI entry point with `commander`
- [x] Add `ai-office start` / `stop` for daemon management (Implemented Client-Server model)
- [x] Implement `ai-office project create "<description>"` (primary entry point)
- [x] Add `ai-office status` showing CEO, teams, workers, and their states
- [x] Implement `ai-office approve <request-id>` and `reject` for approval gates
- [x] Add `ai-office approve-plan <projectId>` for plan approval
- [x] Implement `ai-office project re-evaluate <projectId>`
- [x] Add automatic projectId detection from CWD
- [x] Add `ai-office project resume [projectId]` to resume paused projects
- [x] Add `ai-office answer <worker-name> "<response>"` for worker questions (via `ai-office respond`)
- [x] Add `ai-office dismiss <message-id>` to dismiss/cleanup incoming messages
- [x] Implement `ai-office team list`, `show`, `terminate` (via `ai-office project team get/update`)
- [x] Add `ai-office worker list`, `show`, `terminate`, `pause`, `resume` (via `ai-office project pause/delete`)
- [x] Implement `ai-office position list`, `show`
- [x] Add `ai-office backend list`, `get`, `update` (delete not implemented per requirements)
- [x] Implement `ai-office models list`, `inspect`
- [x] Add `ai-office log` with filtering by team, worker, time range
- [x] Add `ai-office inbox` to list incoming questions, approval requests, and resumption prompts

## Phase 7: Inter-Agent Communication

- [x] Implement event bus for worker-to-worker messaging
- [x] Add `ask_worker` tool with blocking and non-blocking modes
- [x] Create request-response tracking with timeouts
- [ ] Implement CEO mediation for cross-team communication
- [ ] Add notification system for user when workers need input

## Phase 8: Specialized Workers

- [ ] Implement custom position creation flow (not from template)
- [ ] Add specialized worker proposal by CEO (with user approval)
- [ ] Create one-off worker lifecycle (no template, fully custom config)
- [ ] Implement manual team modification by user (add/remove workers)

## Phase 9: Resilience & Polish

- [ ] Add graceful shutdown (save all states, pause execution)
- [ ] Implement crash recovery (resume from last known state)
- [ ] Add configuration hot-reload for positions and backends
- [ ] Implement cost tracking (token usage per backend)
- [ ] Add comprehensive error handling with user-friendly messages
- [ ] Create example projects in `examples/` directory
- [ ] Write integration tests for core workflows

## Phase 10: Documentation

- [ ] Complete ARCHITECTURE.md with component diagrams
- [ ] Complete DESIGN.md with decision records
- [ ] Complete SCHEMA.md with full YAML reference
- [ ] Add inline help to all CLI commands
- [ ] Create tutorial: "Your First AI.Office Project"

## Phase 11: HTTP API & Modernization

- [x] Refactor bare Node.js HTTP server to Express.js ✓
- [x] Extract routes into resource-based components (CeoResource, OfficeResource, etc.) ✓
- [x] Optimize resource organization with path prefixes (e.g., `/office/`, `/projects/`) ✓
- [x] Move team and worker interactions to dedicated resource components ✓
- [x] Prepare for OpenAPI documentation ✓
- [x] Clean up and modernize daemon communication ✓
- [x] Replace `supertest` with native `fetch` API in tests ✓
- [x] Set up automated OpenAPI specification generation ✓

## MVP Definition

The MVP is complete when:

1. User can run `ai-office start` and see CEO is active
2. User can create a project with `ai-office project create`
3. CEO analyzes and proposes a team (positions + names)
4. User approves team via CLI
5. CEO spawns workers and creates plan
6. User approves plan via CLI
7. Workers execute projects with file operations and code execution
8. Workers ask user questions when stuck (`ai-office answer`)
9. User can view status and event logs
10. Team completes and delivers output

## Post-MVP (Future)

- [ ] GUI with office floor visualization (Tauri/Electron)
- [ ] Web server mode for remote access
- [ ] Plugin system for custom tools
- [ ] MCP (Model Context Protocol) server integration
- [ ] Advanced monitoring and observability dashboard
- [ ] Multi-user support with authentication
- [ ] Worker learning/memory across projects
- [ ] Automatic position suggestion based on project patterns

## Critical Issues Identified

### Configuration System
- [x] Implement actual position template files (all major roles)
- [x] Implement backend registry and actual integration
- [x] Configuration loading functions exist and backend integration is working

### CEO Agent Implementation
- [x] CEO agent class implemented with real logic (ProjectManager)
- [x] Project submission and team management functions implemented
- [x] Integration with Mastra for actual AI capabilities implemented

### Data Layer
- [x] Turso/libSQL database integration implemented
- [x] Core data structures for worker state, project queues, etc. implemented

### CLI Interface
- [x] CLI entry point exists and basic commands implemented (start, stop, status, project create, approve, reject, models list)
- [x] Core functionality for worker control and detailed status implemented

### Critical Missing Components
- [x] Worker spawning and lifecycle management implemented
- [x] Project execution engine: `execute_code` tool implemented
- [x] Shell command execution: `execute_command` tool implemented
- [x] Web search: `web_search` and `web_browse` implemented
- [x] Inter-agent communication system (event bus and higher level tools implemented)
- [x] Tool system integration implemented
- [x] Event logging and monitoring implemented via structured Logger
