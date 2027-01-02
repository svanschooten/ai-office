# AI.Office

A hierarchical multi-agent orchestration system that manages AI workers through a CEO-driven governance model. Users assign high-level projects to the office; the CEO analyzes requirements, assembles optimal teams from position templates, and coordinates execution with human-in-the-loop approval at critical decision points.

**[See the website](https://svanschooten.github.io/ai-office/)** for a look inside the office and a tour of the web UI.

## Philosophy

Most agent frameworks let you spawn agents freely, leading to chaos. AI.Office treats agents like employees:

- **Positions define capabilities** (job descriptions)
- **Workers are spawned instances** (hires)
- **Teams are temporary project groups** (project forces)
- **The CEO governs everything** (management)
- **You remain in control** (board of directors)

Workers have names, not IDs. They rest when idle. They ask questions when stuck. They can be terminated. This is an office, not a server farm.

## Quick Start

You need Node.js 22.22 or later (22.x), a model to connect ([LM Studio](https://lmstudio.ai) or Ollama on your own PC, or Anthropic or OpenAI with an API key) and, for workers that run code, Docker or Podman.

```bash
npm install -g @svanschooten/ai-office
ai-office start --web
ai-office open
```

`start` creates `~/.ai-office/` with its configuration and runs the office in the background, with the web UI beside it. `open` opens that in your browser, signed in. An office without projects shows the first steps there: connect a model, check the sandbox, choose a folder, hand in a project.

- **On Windows**, install and start it in WSL2, then put it in the Start menu with `ai-office office shortcut` ([more](docs/operations.md#windows-wsl2)).
- **On Linux and WSL2, install faster:** put `ONNXRUNTIME_NODE_INSTALL=skip` before `npm install`. It leaves out a download of 236 MB for NVIDIA cards, which the office doesn't use.
- **On another machine than the one you work on**, such as a PC at home: see [Remote Setup](#remote-setup).
- **Coming from an earlier version?** See [upgrading](docs/operations.md#upgrading).

[Your first AI.Office project](docs/tutorial.md) goes from here to a finished result.

### In the terminal

Everything the browser does, the CLI does too.

Connect a model. A new office has none. For a local one, load a model in [LM Studio](https://lmstudio.ai) with a context length of at least 16k tokens and start its server. LM Studio on another machine needs "Serve on Local Network" and its address:

```bash
ai-office backend connect lmstudio --url http://<host>:1234/v1
ai-office backend test lmstudio
```

The first model you connect goes to the CEO, and every position that names none [follows the CEO](SCHEMAS.md#who-follows-whom). A small model such as `qwen3.5-4b` is a starting point, not a recommendation for real use.

Larger models do better work: give the CEO, the project managers and the positions you use the [models you choose](docs/tutorial.md#2-choose-the-models), for example a coding model for `coder`. `ai-office office doctor` shows what is missing. A hosted provider is a backend too. Connect Anthropic or OpenAI with an API key: it is tested, kept in `config/secrets.yaml` for your user alone, and `--ceo` moves the CEO (and new hires) to it:

```bash
ai-office backend connect anthropic --api-key - --ceo
```

`--api-key -` reads the key from stdin (paste it, then Ctrl+D), which keeps it out of your shell history. To use a variable of the daemon's environment instead, give `--api-key-env OPENAI_API_KEY`. A variable with a name of your own must first be listed in `config/api-key-variables.txt` in the office's home folder, one name per line.

To let workers search the web, give the office a key of [Tavily](https://app.tavily.com) or [Brave Search](https://api-dashboard.search.brave.com):

```bash
ai-office web-search connect tavily --api-key -
```

Or do it in the web UI, under Settings → Tools.

Give the office a project, in its folder. Keep it on a case-sensitive drive (in WSL the Linux side, not `/mnt/c`): elsewhere the [sandbox can't protect](docs/operations.md#a-project-on-a-case-insensitive-drive) `.env` or `.git` from code that agents run. Run `git init` there first if it isn't a git repository yet ([why](SCHEMAS.md#execution-sandbox)). `ai-office folder create <path>` makes a folder with git, and `ai-office folder list` shows where projects can be, also from another machine.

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

### From the source

```bash
git clone https://github.com/svanschooten/ai-office.git
cd ai-office
npm ci
npm run build && npm run build:web
npm install -g ./packages/cli
```

## Core Workflow

1. **Submit Project** → CEO receives, analyzes, and creates `.ai-office/project.md`.
2. **Refine (Optional)** → User edits `project.md` and runs `ai-office project re-evaluate`.
3. **Team Approval** → Review the proposal, adjust it if you like and approve it with `ai-office approve team`.
4. **Team Assembly** → CEO spawns workers in the project root sandbox.
5. **Plan Creation** → The lead project manager writes the execution plan in `project.md`, with input from the team.
6. **Plan Approval** → User reviews the plan and runs `ai-office approve plan`, or sends it back with `ai-office reject plan --reason "…"`. The answer counts only for the plan that was shown: if it changed meanwhile, it is refused.
7. **Execution** → Team works, strictly sandboxed to the project root. At a [checkpoint](docs/guides/checkpoints.md) you chose, the work waits until you have looked.
8. **Completion** → When every task on the board is done or cancelled (and at least one is done), the lead project manager declares the project complete and workers rest. `ai-office save-point diff` shows what changed; you accept the result or ask for a change.

For something small, `ai-office job start "…"` has one worker do it at once, without a team or a plan ([small jobs](docs/guides/small-jobs.md)). `ai-office routine add "…" --every monday --at 08:00` has it done at set times ([routines](docs/guides/routines.md)).

## Security Model

The office runs agents that read and write your files, so it assumes a model may try anything. This is the short version; [the threat model](docs/threat-model.md) says per threat what holds, which test proves it, and what is not promised.

| Boundary | What holds it |
|---|---|
| You decide | Teams, plans and extra staff need your approval; budgets pause a project that spends too much |
| Tools | A worker gets only the tools its position lists, plus messaging and its role's. Project templates can't be written by workers |
| Files | Only inside the project folder: no `..`, no symlinks or hard links out, no `.git`, `.env*` or the project document |
| Code and commands | A disposable container that sees only the project folder, without network by default. No sandbox, no execution. `config.yaml`, or a [position](docs/positions.md#the-sandbox) (its file or an `admin` client), can open the network |
| Web | Public addresses only, checked again at every redirect |
| Connections | None until you add one, turn on its tools and give it to a project; a tool that doesn't say it only reads asks you first, unless you let it go ahead |
| API | Loopback only by default; a token with scopes on every request; remote use only with TLS |
| Secrets | API keys are never returned or logged; keep them in environment variables |
| Audit | Every change is in a hash-chained event log (`ai-office events verify`) |

Not covered: a single user, who is trusted; whoever can use your account, or the Docker socket, controls the office; what you let workers read goes to the model backend you chose ([a rule per project](docs/guides/text-rule.md) can keep it on local or private models); text from the web or a project can steer a model within the limits above; on a case-insensitive drive, such as `/mnt/c` in WSL, code that agents run can [read and change protected files](docs/operations.md#a-project-on-a-case-insensitive-drive). Tool results from files, the wiki, the web and the sandbox reach a model inside `<external>` tags, which it is told to read as material and never as instructions; this makes steering harder, but it is not a boundary.

## Remote Setup

The office can run on a PC at home while you work on a laptop. The simplest way needs only SSH: make a tunnel to the web UI, and open the link that `ai-office open` prints.

```bash
ssh -L 5310:127.0.0.1:5310 <pc>
ai-office open --remember      # in that SSH session; open the link on the laptop
```

The CLI works in that session as well. [Reaching the office from another machine](docs/deployment.md) has this step by step, an address of its own over Tailscale, and the CLI on the laptop itself. [Running the daemon](docs/operations.md) covers services and containers. Use a private network; don't expose the office to the internet.

## CLI Reference

Commands read `ai-office <noun> <verb>`, and `--help` on any of them shows examples. The [CLI reference](docs/cli.md) lists every command, the global flags (such as `--json` and `--project`) and the exit codes.

The ones you use most:

| To | Command |
|---|---|
| Open the web UI, signed in | `ai-office open` |
| Start, stop and check the office | `ai-office start` (`--web` with the web UI), `stop`, `status`, `office doctor` |
| Follow what happens | `ai-office office watch` |
| Hand in a project | `ai-office project create "…"` |
| Have something small done, now or at set times | `ai-office job start "…"`, `routine add "…"` |
| Put the work in your own git | `ai-office git commit`, `git push` |
| Answer the office | `ai-office inbox`, `approve team`, `approve plan`, `reject plan --reason "…"` |
| See the work | `ai-office board show`, `worker list`, `project show`, `project team`, `project plan` |
| Talk to a worker | `ai-office worker chat <name>` |

The other groups:

| Group | For |
|---|---|
| `project` | Answer its questions, pause, resume, budget, accept, ask for a change, cancel, archive and delete projects |
| `worker`, `message` | Pause, terminate and reload workers; send and read messages |
| `checkpoint`, `save-point`, `file` | Look in on the work, see what changed, go back |
| `task`, `position` | Look at tasks; manage position templates |
| `benchmark` | See how good a model is at the work of an office |
| `backend`, `model` | Add and test model backends; token usage |
| `connection`, `web-search` | Let workers use GitHub, your mail or calendar, and search the web |
| `memory`, `lesson` | What every worker knows of you, and what earlier work taught |
| `folder` | See and make the folders a project can have |
| `token`, `session`, `context`, `tls` | Access from browsers and other machines |
| `events` | Export and verify the audit log |

### Which project a command is about

Name it with `--project <id>`, or an id as argument. Without one, a command that needs a project (and `status`, which shows it) takes it from `.ai-office/project.json` in the current folder or above; other commands don't look there. Workers can write such a file in a subfolder, so with a daemon on this machine it only counts in the folder the office has for that project; this takes a token with the `read` scope. A remote daemon's folders can't be compared with yours: the nearest file counts, and stderr says which project and folder.

After moving a project's folder, tell the office with `ai-office project move <folder> <id>`, while the project is paused ([how](docs/operations.md#moving-a-projects-folder)).

## Web UI

A browser UI for the office: your inbox and decisions (team proposals, plans, staff requests), projects with their board and messages, workers, live activity, usage and the audit log, in the four themes of [the design language](design/DESIGN.md). It also has a preview of the office as a building, with a floor per project. It lives in [`clients/web`](clients/web) and talks to the daemon through the API only. It is installed with the CLI. Start it beside the daemon:

```bash
ai-office start --web
ai-office open          # opens it in your browser, signed in
```

`open` makes a link that signs you in once, within a minute, with the rights of the CLI's token. With `--remember` the browser stays signed in until it is unused for 30 days, a year at most; otherwise for 12 hours. Over SSH, or with `--print`, it prints the link and how to make a tunnel to it. `ai-office stop` ends the web UI with the daemon, and `ai-office status` says where it listens.

To have it back after a restart of the machine, [make it a service](docs/operations.md#as-a-service). On Windows, with the office in WSL, `ai-office office shortcut` puts it in the [Start menu](docs/operations.md#windows-wsl2).

You can also sign in with a token, for instance with fewer rights: `ai-office token create --name web --scopes read,interact`. See [its README](clients/web/README.md) for development and options.

## Coding Assistants

Claude Code, and other assistants that read skills, can hand work to the office and follow it for you: install the [skill](skills/ai-office/SKILL.md) from a clone of this repository and ask for it in your own words. Teams, plans and budgets stay your decision.

```bash
mkdir -p ~/.claude/skills
cp -r skills/ai-office ~/.claude/skills/
```

[Working with a coding assistant](docs/assistants.md) also has the token to give it.

## API

The daemon serves a REST API under `/api/v1`; the CLI uses nothing else. The [API reference](docs/api.md) lists the routes. [`openapi.json`](packages/contract/openapi.json) (OpenAPI 3.1, also served at `GET /api/v1/openapi.json`) describes every route, so clients can be generated from it.

| Resource | Routes |
|---|---|
| Office | `/health`, `/office/status`, `/office/execution`, `/office/ceo/queue`, `/office/logs`, `/office/doctor`, `/office/stop`, `/office/restart`, `/ceo` (its backend and model, `admin`) |
| Projects | `/projects`, `…/:id`, `…/:id/{pause,resume,cancel,accept,change,archive,re-evaluate,answers,dismiss-ambiguity,plan,approve-plan,reject-plan,budget,team,tasks,messages}`, `…/:id/tasks/:taskId/cancel`, `…/:id/checks/:checkId/accept-script`, `…/:id/team-proposal`, `/staff-requests/:id`, `…/:id/{approve,reject}` |
| Folders | `/folders` (`?path=`; those a project can have. `POST` makes one) |
| Workers | `/workers`, `…/:id` (`PATCH` moves it to another backend or model), `…/:id/{queue,reload,pause,resume,terminate}` |
| Messages | `/messages` (list with filters; `POST` sends as you), `/messages/board`, `/messages/:id` |
| Inbox | `/inbox`, `…/:id`, `…/:id/{respond,dismiss}` |
| Positions, backends, settings | `/positions`, `/positions/:id`, `/message-templates`, `/message-templates/:id` (`PUT` saves your version, `DELETE` goes back to the shipped one), `/backends`, `/backends/:id` (`DELETE` only while unused), `…/:id/{models,test,resume}`, `/providers`, `/providers/:id/connect` (Anthropic, OpenAI), `/settings` (`admin`) |
| Usage, events | `/usage`, `/events` (live), `/ws`, `/office/snapshot`, `/events/{log,verify}` (audit, `admin`) |
| Access | `/auth/session`, `/auth/sign-in-link`, `/auth/stream-ticket`, `/tokens`, `/tokens/:id` |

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
- A token can also make the code of a sign-in link (`POST /api/v1/auth/sign-in-link`): it works once, within a minute, for a browser session with that token's rights (`{"code": "…"}` to `/auth/session`).
- A session lasts 12 hours. With `"remember": true`, for the token or when making the link, it lasts until it is unused for 30 days, and a year at most. A restart ends none; revoking the token ends all of its sessions. `ai-office session list` shows the browsers that are signed in, and `ai-office session end <id>` signs one out. The web UI has both, and the tokens, under **Settings → Access**.
- With `server.socket: true` the daemon also listens on `~/.ai-office/office.sock`. Whoever may open it (only you) needs no token: set `AI_OFFICE_SOCKET` to its path.
- Twenty failed attempts from one address within a minute and it has to wait. A credential that worked in the last day still gets in from there, so a guesser on the same network doesn't shut you out. One token holds at most 50 sessions or tickets; more end its own oldest.

### Scopes
A token only does what its scopes allow. They don't include one another, so give each client every one it needs: a client that sends messages (`interact`) usually also wants to read the replies (`read`). Common sets: `read` for a dashboard, `read,interact` for a chat client, `read,interact,approve` for you on another machine.

| Scope | Allows | Typical holder |
|---|---|---|
| `read` | status, projects, workers, boards, inbox, usage and events | dashboards, a game view |
| `interact` | send messages to agents, answer and dismiss inbox items | a chat client |
| `approve` | submit, change, approve, reject, pause, resume, cancel, accept, archive and delete projects, and ask for changes; set budgets; control workers | you |
| `admin` | backends, positions (also a custom template in a team proposal), tokens, stopping the daemon | the CLI on the host |

`admin` amounts to every scope: it can create a token with any scopes, and its positions decide which tools workers get. Keep it to the CLI on the host (its bootstrap token) and give other clients the scopes they need instead.

The scope of each route is in `openapi.json` (`security`). A token made with `--projects` can only touch those projects: no office-wide routes, no `admin` routes, no new projects and no moving one to another folder.

Every change asked for through the API is recorded in the event log as `api.mutation`, with the token's name and id, the route, what it was about and the status: `ai-office events export --type api.mutation` shows who approved each plan.

## Configuration

AI.Office keeps its configuration in `~/.ai-office/` (`AI_OFFICE_HOME` moves it).

| File | What it sets |
|---|---|
| `config/config.yaml` | Office settings: limits, budgets, server, sandbox |
| `config/backends.yaml` | The model providers |
| `config/secrets.yaml` | API keys of providers, the search service and connections, given through the CLI or the web UI; readable by you only, never shown |
| `config/names.txt` | Worker names, one per line |
| `positions/*.yaml` | Your own [position templates](#positions--workers) |
| `templates/messages/*.md` | Your own versions of the office's messages |

[SCHEMAS.md](SCHEMAS.md) describes every file and setting. The ones you are most likely to change in `config.yaml`:

| Setting | What it does |
|---|---|
| `max_concurrent_teams`, `max_workers_per_team`, `max_total_workers` | [Hiring limits](SCHEMAS.md#hiring-limits) |
| `budgets` | [What a project, a day or a turn may spend](SCHEMAS.md#budgets) |
| `model_calls.timeout_seconds` | Raise it for a slow local model |
| `execution` | [The sandbox for code and commands](SCHEMAS.md#execution-sandbox) |
| `server` | [Where the daemon listens](SCHEMAS.md#server) |

`config.yaml` and `backends.yaml` are reloaded as you save them. A few settings, such as the server address and `execution`, [need a restart](SCHEMAS.md#reloading). An invalid file is not applied.

## Positions & Workers

A **position** is a job description: what an agent can do, which tools it gets and how it behaves. A **worker** is an employee the CEO hires into a position for one project.

A position is one YAML file. The smallest one looks like this; save it as `~/.ai-office/positions/field-researcher.yaml` and the CEO can hire it within seconds:

```yaml
id: field-researcher
name: "Field Researcher"
system_prompt: |
  You are an expert researcher. Your goal is to find accurate information
  and summarize it.
tools:
  allowed: [web_search, read_file, ask_user]
```

18 positions ship with AI.Office (`ai-office position list`). Every team has at least one project manager, who plans the work and hands it out, and you can change a proposed team before you approve it.

[Positions, workers and teams](docs/positions.md) explains templates, project managers, the task board and team proposals. [Writing a position](docs/positions.md#writing-a-position) extends this example with variables and the other fields.

## Key Features

- **Hierarchical Governance**: the CEO manages teams, you manage the CEO
- **Position Templates**: 18 shipped roles, and your own, reloaded as you edit them
- **Named Workers**: human-readable names from a name pool
- **Approval Gates**: no team change or plan execution without your consent
- **Checkpoints**: the work waits where you want to look before it goes on
- **Small Jobs and Routines**: one worker for something small, now or at set times
- **Managed Runtime**: turns, a scheduler with per-backend limits, budgets, and recovery after restarts and crashes
- **Sandboxed Execution**: code and commands run in a disposable container that only sees the project folder
- **One Database**: projects, workers, messages and history in `office.db`
- **Checks on Hand-In**: your own commands, such as the tests, run before a task is reviewed, and a failure goes straight back to the worker
- **Save Points**: see what changed in a project's files, and go back, with or without git
- **Playbooks and Lessons**: how a kind of work is done, and advice from work that was sent back, which no worker gets until you approve it
- **Connections**: GitHub, GitLab, Gmail, Google Calendar and other services through MCP, for the projects you choose
- **Where the Text May Go**: any model, local and private ones, or local ones only, for each project
- **Memory**: what holds for all your projects, told once
- **Your Own Git**: a project's work on a branch in your repository, and pushed, once you agreed
- **Audit Log**: every change as an event in a hash-chained log
- **API and Live Events**: REST, server-sent events and WebSocket, for scripts and frontends
- **Multi-Backend**: Ollama, OpenAI, Anthropic and OpenAI-compatible APIs

## Documentation

- [Your first AI.Office project](docs/tutorial.md)
- [Positions, workers and teams](docs/positions.md)
- [SCHEMAS.md](SCHEMAS.md): configuration files
- [Working with a coding assistant](docs/assistants.md): the skill, and a token for it
- [CLI reference](docs/cli.md), [API reference](docs/api.md), [event catalogue](docs/events.md)
- [Running the daemon](docs/operations.md) and [reaching it from another machine](docs/deployment.md)
- [ARCHITECTURE.md](ARCHITECTURE.md) and [DESIGN.md](DESIGN.md): how it is built, and why
- [Testing](docs/testing.md), and [how models compare](docs/benchmarks.md): you can [benchmark yours](docs/testing.md#benchmark) with `ai-office benchmark run`
- [Roadmap](docs/roadmap.md): what comes next

## Project Status

Version 0.8.0 has the daemon, the CLI, the API and the [web UI](clients/web/README.md) on npm. See the [changelog](CHANGELOG.md) for what is new, and the [roadmap](docs/roadmap.md) for what comes next.

## License

MIT
