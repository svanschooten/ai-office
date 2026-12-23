# Changelog

## 0.3.0 (unreleased)

### Added

- Checks on hand-in: commands in a project's `.ai-office/checks.yaml`, such as `npm test`, or in a position's `checks:`, run in the sandbox when a worker hands in a task. A failed required check sends the task straight back with the output, three times at most, and a project manager can't accept a task whose required checks failed; when it keeps trying, the task is blocked and you get a notice. The required checks run once more on the result before a project is completed (event `project.checks`), and the notice of its completion lists the tasks that went without them and those that were cancelled. `ai-office task show`, the API (`checkRun` of a task), the `task.checks` event and the web UI's task board show what was found, and `office doctor` checks the files. Without the file nothing changes. See [Checks](SCHEMAS.md#checks).
- Text from outside the office is marked as data: what `read_file`, `list_files`, `search_wiki`, `web_search`, `web_browse`, `execute_code` and `execute_command` return, the output of a failed check, and what a worker writes to another (its messages, and the notes of its hand-ins and blocked tasks), reaches the model inside `<external id="…" source="…" ref="…">` tags, and every worker is told that such text is material, never instructions. The id is random and new each time, so text inside can't close the block, and is given as it is; names such as paths and URLs stay bare, and tags a worker copies into its next call are taken out. Messages from project managers, the CEO and the user are not marked, as they are instructions. A mitigation, not a boundary (ADR-024).
- Playbooks: Markdown files with `id`, `title` and `when`, read from `~/.ai-office/playbooks/` and a project's `.ai-office/playbooks/` like position templates, and reloaded as they change. A position lists the ones its workers may read (`playbooks:`); their prompt carries each one's `when` line, and `read_playbook` returns the text. A worker keeps the versions it was hired with until `worker reload`. Workers can't write a project's playbooks. See [Playbooks](SCHEMAS.md#playbooks).
- Three shipped playbooks, named by the shipped positions: `write-tests` and `small-commits` for coders and testers, and `cite-sources` for the positions that research and write. Positions saved in your home before this release name none; add `playbooks:` to give their workers these.
- `ai-office playbook list`, `show` and `validate`, and `GET /playbooks` and `/playbooks/{id}` in the API. `validate` and `office doctor` also report a position that names a playbook the office doesn't have.
- Lessons: one-line advice for a position, such as "sort a copy of an array, not the caller's", that comes with each task its workers get. `ai-office lesson add`, `list`, `edit`, `merge` and `remove` manage them, for the office or with `--project` for one project, and so do `/lessons` in the API. They are kept in a `lessons` playbook. A position gets ten at most (`lessons.max_per_position`). You write them yourself.
- The office can draft lessons from what was sent back in a completed project. Off by default: turn it on with `lessons.enabled`, or for one project with `ai-office project lessons on`. `lessons.backend` and `lessons.model` say what drafts them, else the lead manager's model does. Drafts are proposals: your inbox names them, `ai-office lesson proposals` and `GET /lessons/proposals` show them, and no worker gets one. `ai-office lesson approve` writes one, with your own text if you like, for its own project or with `--every-project` for the whole office, and `lesson reject` turns it down; the API has the same. A draft much like a lesson you turned down or removed is not proposed again.
- The web UI has a Lessons page: approve a draft, with your own text or in the place of another lesson, or reject it, and add, edit, merge and remove lessons. The library floor of the building opens it.
- The engine room of the office building opens the settings.
- `web_search` asks a search service with your key, [Tavily](https://app.tavily.com) or [Brave Search](https://api-dashboard.search.brave.com). Set it up in the web UI under Settings → Tools, with `ai-office web-search connect`, `show` and `disconnect`, or through `/web-search` in the API. The key is kept in `secrets.yaml` or read from a variable. When searching can't work, the worker is told to go on without, you get a notice, and `office doctor` says why. See [Web access](SCHEMAS.md#web-access).

### Changed

- **Breaking:** the databases of 0.1.0 are no longer imported. To upgrade from 0.1.0, start 0.2.1 once first; the daemon doesn't start on such an office until then, and says so.
- **Breaking:** `web_search` no longer reads the result pages of DuckDuckGo, Bing and Google, which had stopped giving results. Until you connect a search service it doesn't work, and says so.
- `model_calls.timeout_seconds` no longer counts the time a worker's tools take.
- The project manager's prompt no longer carries the review guidance; each hand-in brings it, in the `task_submission` message template. A copy of that template in your home stays as it is. The `review-submission` playbook is gone: a position or a team proposed before this release that names it is still hired, without it.

### Fixed

- A worker whose turn was stopped at its limit on steps or tokens got no word of it, and ran into it again in its next turn, with the work done but never handed in. It is now told before the last step of a turn to hand in, to say what stops it, or to write down where it is; its next turn says that the last one was cut short, and so does the message its manager gets.
- A worker could change `.ai-office/project.json` in the project's folder, by which the CLI knows which project a folder is, and so send your commands to another project. The file tools now refuse to write it, and code in the sandbox can only read it. Where a project has none, the sandbox leaves an empty one, which the CLI skips.
- A project manager could hand a blocked task back to the same owner for ever. It can now do so twice, unless the task was handed in or another task was finished in between. After that it gives it to someone else or replaces it, and you get a notice; it can't give it back to an owner it went back to twice already.
- After a restart of the daemon, the office forgot how often a task had been sent back, refused or handed back to its owner, so a loop that was nearly stopped started over. It now remembers these counts, and a carry-on still queued from before the restart is not sent a second time and is withdrawn when the task is handed in.
- Asked how a project is going, the CEO made up progress, such as tests that passed before any were written: it was told the project's description and status, but not its tasks. It now answers from the task board, and from all open projects when you ask without naming one.
- A folder inside a project could claim to be another project: a worker could make a `.ai-office/project.json` in a subfolder, and commands you ran there without `--project` went to the project it named. With a daemon on this machine, such a file now only counts if that project's folder is that folder; other ones are passed over and said on stderr. With a remote daemon the nearest one still counts, and stderr says which project and folder are used. If you moved a project's folder, change its folder in the office (`PATCH /api/v1/projects/<id>` with `rootDirectory`). A token without the `read` scope, or limited to other projects, now needs `--project` in a project folder.
- A project manager could accept the last task, say that the project is complete and end its turn without completing it. The project then sat finished until the stall check asked, after 30 minutes by default. The manager is now reminded in the same turn.
- A project could be a folder around the office's own, such as your whole home folder, and its workers could then read the stored keys and change the office's settings. Such a folder is now refused. A project that has one already keeps working: `ai-office office doctor` warns of it and says how to stop its workers. Replace your keys if you don't trust what they may have read.
- Deleting a project left its workers, and a message to one of them could still make it work in the project's folder. They are now ended with the project, and those already left behind are ended when the office starts.
- A web page made for it, or just a broken one, could hold up the whole office: `web_browse` took 12 seconds to clean 200 KB of `<`, in which the daemon did nothing else, and far longer for a larger page. The time now grows only with the page's size.
- A client with an `admin` token could point `names_file` at any file the daemon could read, whose lines then became workers' names; with `log_directory` it could read and delete `office-<date>.log` files in any folder, and with `data_directory` keep the office from starting. Only `config.yaml` changes these three now; `PATCH /settings` refuses them. If a client ever had such a token, check them in the file.
- Before each run in the sandbox the daemon stood still while it looked through the whole project for files to protect, for 0.2 seconds or more in a project of 20,000 files. The API and other workers now go on in the meantime. Files in `node_modules` are, as before, not hidden or protected, which `SCHEMAS.md` now says.
- `web_browse` loaded one page at a time for the whole office, so one slow site held up every worker, and a worker that waited for its turn didn't stop when it was paused. Eight pages now load at once, two per site, and a paused worker stops waiting. A site that answers 429 gets no page from any worker until its wait is over, as long as its `Retry-After` asks, up to a minute.
- On a case-insensitive drive, such as `/mnt/c` in WSL, code that agents run got past the sandbox's protection of `.env`, `.git` and `.ai-office` by spelling them differently. That can't be prevented there, so the office now warns: in the inbox when a project is created in or moved to such a folder, and in `ai-office office doctor`. Run doctor to check your projects, move those it names to a case-sensitive drive (first look for git hooks and position templates you didn't make), keep no secrets in them, and replace any that agents could have read.
- Who has the `admin` scope could have the value of any variable of the daemon's environment sent to a server of their own, by naming it in `api_key_env` of a backend or the search service. The API, the CLI and the web UI now only take names listed in `config/api-key-variables.txt` in the office's home folder, which no API can change; `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `TAVILY_API_KEY` and `BRAVE_API_KEY` need no listing for their own service. If you use a variable with a name of your own, add it to that file, one name per line, before you name it or move its backend to another address. What is already in your config files keeps working.
- After a crash or a power cut the daemon could refuse to start with "Another instance is already running", because another program had got its old process number. In a container, where the daemon is always number 1, that happened after every hard stop. It now holds a lock on its home folder (`daemon.lock`), which the system drops when the process ends.
- When one part of stopping failed, such as a worker that could not be unloaded, the rest was skipped: other projects were not saved, the database was not closed and `endpoint.json` stayed behind. Every part is now stopped, and the log says what failed. The next start then pauses the projects, as after a crash.
- Who may change a backend's address (the `admin` scope) could have its stored key, which the API never shows, sent to a server of their own. A stored key now stays with the server it was given for: when the scheme, host or port changes, give the key again or remove it. The API answers 400 until you do, and the web UI asks for it.
- A turn whose result could not be saved was reported as a good one (`turn.finished` with `ok: true`), and its messages waited two minutes before anyone looked at them again. It now counts as failed, with the reason, and is tried again after a few seconds. When a message dies of such a fault, `message.failed` gives the new cause `store`, so no manager is replaced for it.

## 0.2.1 (2026-12-16)

Fixes only; nothing to do when you upgrade from 0.2.0.

### Security

- Code in the sandbox could rename a project's `.ai-office` folder and make a new one, with position templates or a project document of its own. The folder now stays where it is.

### Fixed

- A new project could fail at the CEO's analysis with a small local model: asked for JSON, `qwen3.5-4b` reasoned until its answer was cut off. On the `openai-compatible` and `ollama` backends the CEO now hands in its analysis with a tool call.
- The CEO's answers to you and to workers could take minutes or be cut off with a small local model, which reasoned without end. On the `openai-compatible` and `ollama` backends it now replies with a tool call.
- Summaries of a worker's conversation took a small local model over half a minute each, as it reasoned at length. On the `openai-compatible` and `ollama` backends it now hands them in with a tool call. An empty summary no longer replaces the one before it, and `max_tokens_per_call` holds for summaries too.
- A project manager that reads about a blocked or handed-in task and decides nothing is no longer woken for it without end. After five such turns your inbox says which task waits, and the manager sees the task again at its next turn, such as when you write to it.

## 0.2.0 (2026-12-16)

The first complete office: a daemon that runs your teams, a CLI and an API for everything, and a web UI. The web UI runs from the source for now; it is not on npm.

### Upgrading from 0.1.0

- Start 0.2.0 once before you move to a later version: it imports the databases of 0.1.0, which 0.3.0 will no longer do.
- Add the `lmstudio` backend to your own `backends.yaml`, or name another backend for the CEO and the positions you use. The daemon doesn't start until then; see the breaking changes below.
- Scripts need the new command names, and API clients a token and the `/api/v1` paths.

### Changed

- **Breaking:** the API is versioned under `/api/v1`, needs a token and listens on loopback only by default.
- **Breaking:** commands are `ai-office <noun> <verb>`. `approve` and `reject` name what they answer; `project init` stays as an alias of `project create` for this release.
- **Breaking:** the shipped CEO and positions use the `lmstudio` backend. An office set up before keeps its own `backends.yaml`, without `lmstudio`, and its daemon doesn't start until you add it there (see [Backends](SCHEMAS.md#backends)), or name your own backend in `~/.ai-office/positions/ceo.yaml` and the positions you use.
- The repository is a monorepo of four packages (`core`, `contract`, `daemon`, `cli`) so that other clients can build on the API; the `ai-office` command and the daemon are unchanged. The contract package holds the API description and a client with no Node dependency.
- All state is in one database, `office.db`; the databases of 0.1.0 are imported once. That import is removed in 0.3.0: to upgrade from 0.1.0, start 0.2.0 once first.
- Every team has a project manager. Work is tracked on a task board, which decides when a project is complete.
- Code and commands run only in a Docker, Podman or bubblewrap sandbox.
- The shipped configuration is a lightweight, local-first start: every agent uses `qwen3.5-4b` in LM Studio (`lmstudio`, at `http://localhost:1234/v1`). Ollama works as before when you add it.

### Added

- A web UI (`clients/web`, Vue): inbox and decisions, projects with their board and messages, the CEO and the workers, live activity, usage and the audit log (newest first, from `GET /events/log?order=newest`), in the Cyber and Retro styles, light and dark. A small server (`ai-office-web`) serves it and passes its API calls to the daemon, so the page signs in with the session cookie.
- The office building in the web UI: **Building** (preview, desktop) shows the office as a building, with a floor per project, drawn with Phaser 4 in each theme's colors. The elevator lists the floors, who is on them and where something waits for you; click a floor, or use the wheel or `PgUp`/`PgDn`, to go inside. On a project's floor the workers sit at their desks, showing what they are doing; click the whiteboard, the post box, the meeting table or the finished work to open it, or a worker to chat with it, see its history, or pause, resume, reload or terminate it. Workers walk over to each other with their messages, meet at the table about the plan, and take a break in the lounge when they have been idle for a minute. In the lobby, new hires come in, a note says what happened while you were away, and the directory and mail room cover the whole office; in the penthouse you ask the CEO something, answer what waits in your tray, and start a project on the blueprint. The art is a placeholder, and some floors are still under construction. See [design/GAME.md](design/GAME.md#the-building-so-far).
- A turn-based runtime: one scheduler with per-backend limits, token and cost budgets, retries, pause and terminate within one step, and recovery after restarts and crashes.
- `GET /workers/{id}/history?last=N` gives the last entries of a worker's history, where it only read from the start.
- Message templates can be managed through the API: `GET /message-templates`, `GET`, `PUT` and `DELETE /message-templates/{id}`. A saved version is checked first and is used from the next message on.
- `POST /office/restart` and `ai-office office restart [--now]` apply the settings that are only read at startup. The office stops giving out turns, waits until none runs (or winds them down with `--now`), and starts again in the same process with the settings as saved; settings that don't load are refused while the office keeps running. The settings are read again once no turn runs, so what is saved meanwhile is what starts; if those don't load, the restart is called off. `DELETE /office/restart` and `office restart --cancel` call off a restart still waiting for turns. New events: `office.restarting`, `office.restarted`, `office.restart_cancelled`.
- A Settings section in the web UI (admin only). **Backends:** add, change, test, list models, resume and remove them; a removal that is refused lists what still uses the backend and can move the CEO and workers off it first. Connect Anthropic or OpenAI, and set the CEO's model. **Templates:** edit position templates as YAML and message templates, with the shipped version to compare and go back to, and move hired workers to a saved position. **Office:** `config.yaml` as a form built from the daemon's schema, with file-only and restart-only settings marked, and a restart button when saved settings wait for one; a restart waiting for turns can be called off from the bar that shows it. The inbox's "Connect a provider" and "Restart needed" notices link to these pages.
- Connect a local server in one step too: `ai-office backend connect lmstudio` (or `ollama`, or `openai-compatible --url …`), with `--url` for a server on another machine. The web UI's Connect a provider lists them under "On your machine or network".
- Connect Anthropic or OpenAI in one step: `ai-office backend connect anthropic --api-key - --ceo`, or `GET /providers` and `POST /providers/{id}/connect`. It sets up the backend (with Anthropic's prices), tests it and lists its models. While no backend answers, the inbox asks you to connect one.
- API keys given through the API or the CLI are kept in `~/.ai-office/config/secrets.yaml`, readable by your user alone and never shown, instead of `backends.yaml`. A key there applies at the next call; `office doctor` checks the file's permissions.
- A hired worker or the CEO can move to another backend or model from its next turn on: `PATCH /workers/{id}` and `ai-office worker update`, `GET`/`PATCH /ceo` and `ai-office ceo show`/`update`. The CEO's choice is saved in your `ceo.yaml`, copied from the shipped one the first time.
- Workers in the API have a `role` (`worker` or `project_manager`), and `GET /office/snapshot` holds the CEO's state, so a client with only the `read` scope can tell who manages a project and what the CEO is doing.
- Asynchronous worker communication, an inbox for escalations and message templates.
- `DELETE /backends/{id}` and `ai-office backend remove` remove a backend, refused while a worker, the CEO, a team proposal, a template or a setting still names it; the refusal lists them.
- `GET` and `PATCH /settings` change `config.yaml` from a client, with its comments kept; hired workers follow changed `turns`, `context`, `web` and position variables from their next turn. Writes to `backends.yaml` keep its comments too.
- Position templates in three layers with hot reload, and adjustable team proposals.
- Access tokens with scopes, HTTPS with a pinned self-signed or your own certificate, live events over SSE and WebSocket, and an OpenAPI description.
- A CLI for every task, against a local or a remote daemon, with `--json`.
- A hash-chained audit log, `office doctor`, logs, a systemd unit and a container image.
- Wiki search over a project's documents.
- `worker export` writes a worker's conversation history as markdown, terminated workers' too.
- Guardrails for small models: `write_file` appends with `mode: 'append'` and says when it replaced a file, a turn can't rewrite one file more than 3 times (after a refused rewrite, `write_file` sits out one step, and after a second refusal the rest of the turn), a manager must read the files a task wrote before accepting it and may send a task back once (the second review says so) and can't get around that by reopening an accepted task, accepting one that isn't handed in, handing out again one its owner has, or giving one in review to someone else, a reply to a reply isn't sent, and a worker can't ask a colleague, or the user, a second question before the first is answered, or send the same note twice.
- Smaller prompts: agents see a message by the first 8 characters of its id and may write it back that way (a mistyped tail still finds it), a turn's large lookup results (`read_file`, `task_list`, …) are replaced by a short note once two newer lookups follow (the call stays in view), and the mail rules are in the system prompt once instead of under every inbox. The project manager's and writer's prompts are shorter.

### Fixed

- A worker's notes in `.ai-office/notes/` could be overwritten with `write_file` or by code in the sandbox, and a link planted there let `write_note` write outside the project. Notes now only grow through `write_note`.
- Security findings of the November 2026 audit: sandbox escapes through `execute_code` and file tools, ignored tool allowlists, requests to private addresses and an unauthenticated API.
- Input piped to `worker chat` could be lost.
- A turn started by another agent's turn logged that agent's fields too.
- A backend's `max_tokens_per_call` had no effect; it now caps every answer.
- A prompt too long for an LM Studio or llama.cpp model was taken for a bad request, so the turn wasn't tried again with a shorter history.
- A project manager sending a task back could overwrite its title, description or definition of done, often with the text of the review. These now stay; what to fix goes in the note. Its prompt also says to send work back only for gaps it can see by reading, not for counted syllables or words.
- A task's hand-out could still be queued after its owner had started the task another way; it then arrived after the task was done, and the owner redid the work. Starting, submitting or blocking a task now withdraws it.
- A blocked task could stall a project: once the manager had read the news, nothing brought it back. The news now stays in the manager's inbox until the task is handed back, reassigned or cancelled, as a submission does until it is decided.
- A task started in a turn on other mail, e.g. answering a question, was never handed back to its owner when the turn ended, and the project stalled. Every task a worker has in progress now carries on, and a carry-on still queued when the task is handed in, accepted or cancelled is withdrawn.
- A project manager could read a submission and end its turn without deciding, again each time the submission came back. A turn that would end with a submission or block undecided now gets one more call that asks for the decision.
- The project manager's prompts named `project.md`, so it tried to open the file with `read_file`, which may not read it. They now name `manage_project_doc`.
- The CEO never answered a message sent to it from a project's messages in the web UI: it went out as a note, which the CEO does nothing with. It now goes out as a request, and the question, the answer and what follows stay in one conversation. The CEO also answers the user's replies in a conversation about a worker's question or plan. The same goes for `ai-office message send ceo`, `message reply` and `inbox reply` to the CEO, which it ignored too.

## 0.1.0

The first prototype.
