# Settings From Clients

Proposal of 2026-12-10, built since: see
[phase 6 of the roadmap](../docs/archive/phases-0-to-9.md#phase-6-settings-from-clients-adr-027-done).
"Today" and "What is missing" below are about the office before it. Decision
record: [ADR-027](../docs/decisions/027-settings-managed-from-clients.md).

Today an office is set up by editing YAML files and running CLI commands.
This proposal lets a client (the web UI first) manage backends, templates and
settings, so that a new user can get started without opening a file. Later it
adds a guided "connect to a provider" flow for Anthropic, OpenAI and local
servers.

## What already works

Most of the runtime half is built. The daemon reloads its configuration while
it runs, without stopping work:

| What | Reloaded from the file | Managed through the API | Takes effect |
|---|---|---|---|
| Backends (`backends.yaml`) | Yes, watched | List, add, change, test, list models, resume (`/backends`) | The next model call |
| Position templates | Yes, three watched layers | List, validate, add, replace (`/positions`) | New hires; hired workers after `worker reload` |
| Message templates | Yes, watched | List, read, save, reset (`/message-templates`) | The next message |
| `config.yaml` | Yes, watched | No | Differs per setting, see below |
| The CEO (`ceo.yaml`) | No | No | At the next start |

Details:

- `ConfigReloader` (`packages/daemon/src/runtime/config-reload.ts`) checks a
  changed file with its schema and swaps it in. An invalid file leaves the
  running settings in place and puts the error in the inbox.
- Backends are looked up on every call, so a changed URL, key or limit applies
  to the next call. A fixed backend gives its paused agents turns again.
- Every change, from the file or the API, is sent as a `config.updated` or
  `position.updated` event (admin tokens only). It names what changed, never
  the values.
- A changed `config.yaml` does not reach everything that reads it. Logging,
  team and worker limits, budgets, the scheduler, model calls, the stall
  monitor and shutdown follow at once. `context`, `web` and
  `default_position_variables` are copied into a worker when it is hired, so
  only later hires get them. The office's turn runner reads `turns` once, at
  startup. Seven more settings are listed as needing a restart.

## What is missing

1. **Settings through the API.** Nothing reads or changes `config.yaml`
   except the file itself.
2. **Removing a backend.** There is no `DELETE /backends/{id}` and no
   `backend remove`. Removing one by hand leaves workers, the CEO or templates
   pointing at an id that no longer exists.
3. **Settings that need a restart.** `server`, `workspace_roots`,
   `log_directory`, `names_file`, `embedding_model` and
   `execution` are read once at startup. Changing one only produces an inbox
   notice, and nothing restarts the office safely. `turns`, `context`, `web`
   and `default_position_variables` don't reach what is already running
   either, and nothing says so.
4. **Changing the CEO's backend.** It is in `ceo.yaml`, which has no route
   and is read only at startup.
5. **Message templates through the API.**
6. **Pages in the web UI.** The web client has no page for backends,
   templates or settings.
7. **A first-run flow.** A new office needs a working backend before anything
   else works; today that means editing `backends.yaml` or running
   `backend add` with the right flags.

## Principles

- **The files stay the source of truth.** The API writes the same files a
  person would edit, through the same checks. Editing by hand keeps working,
  and a change made either way reaches the other.
- **Never interrupt a turn.** A change applies between turns. Only the
  settings read at startup need a restart, and a restart waits until no turn
  is running.
- **Nothing is applied half-way.** A change is checked as a whole before it
  is written. An invalid change is refused with the field and the reason, and
  the running settings stay.
- **Secrets go in, never out.** Keys can be set and removed through the API,
  never read back. Responses show `has_api_key` and `api_key_source`, as now.
- **Admin only.** Every route here needs the `admin` scope, without a project
  limit, as `/backends` and `/positions` do now.

## Settings API

```http
GET   /api/v1/settings          → { settings, restart: { needed, keys[] }, restartOnly[], fileOnly[] }
PATCH /api/v1/settings          ← partial settings; null removes a key
```

- `GET` returns the settings as saved in the file, the defaults filled in,
  and which of them are not running yet because they need a restart.
  `restartOnly` and `fileOnly` name the settings a client should label. The
  values of `execution.env` are shown as `[hidden]`; sent back unchanged,
  they stay as they are.
- `PATCH` merges the change into the file, checks the result with
  `GlobalConfigSchema`, writes it and applies it with the same `apply` step the
  file watcher uses. Settings read at startup are written but not applied, and
  the response and `restart` say so.
- A setting is reported as applied only if the running office follows it.
  `turns`, `context`, `web` and `default_position_variables` are changed to be
  read when used, so hired workers and the turn runner follow them from the
  next turn. Any that can't be is listed as needing a restart.
- The route uses the existing `ETag` and `If-Match` versioning, so two
  clients, or a client and an editor, can't overwrite each other unseen.
- **Comments stay.** `config.yaml` is written with the `yaml` package's
  document API (`parseDocument`, `setIn`, `deleteIn`), which keeps comments and
  key order. Today `saveBackendsConfig` writes the whole file from data; it
  should move to the same approach.
- The file watcher sees the API's own write. It compares the result with
  what is running, finds nothing changed, and does nothing.
- **New `server` settings are on trial**, as a mistake there can keep every
  client out. The API notes what the file had (`server-trial.json` in the
  home). After the restart a client has two minutes to call
  `POST /settings/server/keep`; `POST /settings/server/undo` goes back at once.
  Without either the daemon puts the old settings back in the file and
  restarts. A stop or crash during the trial starts it again. Edits of the
  file are not on trial.
- The path in `names_file` is not editable through the API: `GET` and
  `PUT /settings/names` edit the names themselves.
- **What gives agents or others more reach needs a yes.** A server address
  others reach, more proxies, origins or names it trusts, the sandbox's
  network, images, `bwrap` runner and variables, turning it on again, `web.allow_private`, and `workspace_roots`
  outside the ones there were: without `?confirm=` naming each, the daemon
  answers `409 confirmation_required`, and `details` says what each does. It
  decides, not the client, so every client asks. `config.updated` records
  what was agreed to, without values.
- **Paths can't reach other files.** `log_directory` must be new, empty or
  hold only the office's logs, and not be in a project; it is made on saving.
  `embedding_model` takes a folder only from the home's `models/`, where no
  project can be. `data_directory` did nothing and is gone; files that have it
  still load.

## Backends

```http
DELETE /api/v1/backends/{id}    → { success: true }, or 409 with what still uses it
```

- A backend is in use while any of these name it: a hired worker (not
  terminated), the CEO, a slot of a team proposal not hired yet, a position
  template's `default_backend`, the office's `default_backend`, or
  `context.summary_backend`. The `409` lists them in `details`, each with a
  `path` (`ceo`, `workers.<id>`, `teams.<id>.slots.<slot>`, `positions.<id>`,
  `settings.<key>`) and a message, so a client can offer to move them first.
- `ai-office backend remove <id>` does the same.
- **Moving the CEO.** `GET` and `PATCH /ceo` (`admin`) read and set the CEO's
  `backend` and `model`. They write the user's `ceo.yaml`, copied from the
  shipped one the first time, and apply at the CEO's next turn. Either field
  may be left out to keep the current one; the backend must exist.
- **Moving workers.** A new `PATCH /workers/{id}` (`admin`) takes `backend`
  and `model`, applied at the worker's next turn, as `worker reload` is. This is what a client uses
  to move workers off a backend before removing it.

## Templates

- Position templates already have their API. The web page needs a YAML editor
  that shows the errors `POST /positions` returns, a "differs from the shipped
  version" note, and a button to reload the workers hired from an older
  version.
- Message templates get the same three routes as positions:
  `GET /message-templates`, `GET /message-templates/{id}` and
  `PUT /message-templates/{id}`, saving into
  `~/.ai-office/templates/messages/`, and `DELETE /message-templates/{id}`
  to go back to the shipped version.

## Restarting safely

A restart is only needed for the seven startup settings. It never stops a
turn half-way: turns are the unit of work, and everything between turns is in
`office.db`, from which the runtime already recovers after a restart or a
crash.

```http
POST   /api/v1/office/restart   ← { when: "quiet" | "now" }   → 202
DELETE /api/v1/office/restart   → 200, calls off a restart still waiting for turns
```

0. The saved settings are loaded first. If they don't load, the route
   answers `409` with the reason and the office keeps running as it is.
1. The scheduler stops giving out new turns. An `office.restarting` event
   goes out.
2. `quiet` (the default) waits until no turn is running. `now` waits at most
   `shutdown.timeout_seconds`, as stopping does, then ends what is left the
   way a stop does. A `now` sent during a quiet restart makes it go now.
   While a quiet restart waits, `DELETE` calls it off: turns are given out
   again and an `office.restart_cancelled` event (`reason: asked`) goes out.
   Once no turn runs, the settings are read again, so what was saved while
   it waited is what starts. If they no longer load, the restart is called
   off the same way (`reason: invalid_settings`) and the office goes on.
3. The office stops as it does for `office stop`: streams closed, stores
   flushed and closed.
4. A new office is built from the saved settings and started **in the same
   process**. An `office.restarted` event goes out, the inbox notices about
   a pending restart are resolved, and clients reconnect from the snapshot
   as they do after any restart.

Restarting in the same process (built: an earlier version of this design
exited and relied on systemd, a re-run of `office start` or the container's
restart policy) works the same however the daemon was started, keeps its
PID, and needs no supervisor. The office already starts and stops cleanly
many times in one process in the tests.

**When it can't start with the saved settings** (a port that is taken, a
certificate that is gone, a log folder it can't write), it goes back to the
ones it last ran with. The daemon keeps those in `last-settings.json` in the
home folder, `0600`, written once the office has started and on each change
that applies live. Only the settings read at startup go back. `config.yaml`
is left as saved, so nothing the user typed is lost and `restart.keys` still
names what isn't running. `office.restarted` then carries `refused` (the
settings) and `error`, `office restart` exits with 1, the web UI shows both,
and the inbox has a notice until a start works. A start of the daemon does
the same, also when `config.yaml` doesn't load at all: then the previous
settings are used whole. If they don't work either, or no setting that is
read at startup changed, the daemon exits with code 1; a service with
`Restart=on-failure` then starts it again.

`ai-office office restart [--now] [--no-wait]` calls the same route and waits
for `office.restarted` (or `office.restart_cancelled`); `--cancel` calls off
a waiting restart.

The daemon is for local development. A hosted web UI talks to a daemon on
someone's machine, so the restart button must say when the daemon will not
come back by itself.

## Connecting a provider

Built for **Anthropic and OpenAI**, and for OpenAI-compatible servers, Ollama
and LM Studio, which need an address instead of a key.

```http
GET  /api/v1/providers                 → presets, and whether their variable is set
POST /api/v1/providers/{id}/connect    ← { backend_id?, api_key? | api_key_env? }
                                       → { backend, created, test, models[] }
```

1. **Pick a provider.** `GET /providers` gives the presets from one table in
   `core` (`config/providers.ts`): type, the usual environment variable
   (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), where to create a key, and, for
   Anthropic, the recommended models with their prices. It also says whether
   that variable is set where the daemon runs, and which of its
   backends exist.
2. **Give a key**: paste it, or name an environment variable. With neither,
   a backend that already has a key keeps it; a new one uses the
   provider's own variable if the daemon has it.
3. **Connect.** The route adds the backend (or changes it, keeping its
   prices), stores the key, tests it, and lists the models, the recommended
   ones first and without embedding models, which no agent can run on. A
   backend that doesn't answer is kept, so the key can be
   fixed by connecting again.
4. **Use it:** move the CEO to it with `PATCH /ceo`. New hires whose
   position names no backend follow the CEO.

`ai-office backend connect <anthropic|openai> [--api-key - | --api-key-env
NAME] [--id ID] [--model M] [--ceo]` does all of it; `-` reads the key from
stdin, which keeps it out of the shell history.

Local servers are presets too: `lmstudio` (`http://localhost:1234/v1`),
`ollama` (`http://localhost:11434`) and `openai-compatible` (vLLM,
llama.cpp, LocalAI; no default address). They need `--url` instead of a key
when the server is elsewhere, for example on the Windows side of WSL, and
take a key only if the server wants one.

### Where keys are kept

A pasted key goes to **`~/.ai-office/config/secrets.yaml`**, by backend id,
never to `backends.yaml`:

- The file is written atomically with mode `0600` (the user alone); a copy
  that others can read is closed to `0600` when it is read. `office doctor`
  fails when it finds it open, before reading closes it, and says to replace
  the keys in it.
- The office reads it when a key is needed, so a change by hand applies at
  the next call, with no restart.
- The API never returns a key. A backend shows `api_key_source: "secret"`
  and `has_api_key`.
- A key is looked for in the named environment variable first, then
  `secrets.yaml`, then a literal `api_key` in `backends.yaml` (still read,
  with a doctor warning). Giving a key through the API or the CLI removes
  the literal one; removing a backend removes its key.
- `backends.yaml` can then be shared or kept in version control without
  keys.

### First run

At every start the daemon tests its backends in the background. When none
answers, the inbox gets a "Connect a provider" notice (metadata
`connectProvider`), once. It is resolved when a provider connects and
answers, or when a later start finds a backend that does.

Accounts:

- **Anthropic:** an API key from the Claude Console
  (`platform.claude.com/settings/keys`). Signing in with a Claude.ai
  subscription is not offered.
- **OpenAI:** an API key from the OpenAI platform. Whether OpenAI allows
  account sign-in for other applications is not checked; until it is, keys
  only. Its models are listed from the account, without prices.

## Web UI

Built: **Settings** in the web client (admin only), with six tabs. The
settings form is generated from the `Settings` schema in the daemon's own
`/openapi.json`, so it follows the daemon it talks to.

The pages are ordinary admin pages first, and the engine room of the
[office building](GAME.md) opens the same panels:

- **Backends:** a list with state (available, paused, failing), a form to add
  or change one, Test, Models, Resume, Remove (with the `409` explained), and
  "Connect a provider".
- **Templates:** positions and message templates, a YAML editor with errors
  inline, and the workers on an older version.
- **Settings:** grouped forms for the settings the API can change, read-only
  values for the file-only ones, and a banner with a Restart button when a
  startup setting is pending.
- **Tools:** what `web_search` needs.
- **Access:** the signed-in browsers and the access tokens: sign one out, and
  make, limit and revoke tokens.
- **Health:** the checks of `office doctor`, run when asked, the end of the
  daemon's log, and Restart.
- **First run:** an office without projects opens on `/start`: a model, the
  sandbox, a folder, the first project. When no backend answers, the inbox
  has "Connect a provider".

All pages follow the `config.updated`, `position.updated` and
`office.restarting` events, so a change made in an editor or another tab
shows up without a refresh.

## Build plan

Each step is its own pull request.

1. **Remove a backend:** `DELETE /backends/{id}` with the in-use check, and
   `backend remove`.
2. **Move a backend's users:** `PATCH /workers/{id}` and `PATCH /ceo` with
   `backend` and `model`, and `worker update`.
3. **Settings API:** `GET` and `PATCH /settings`, comment-keeping writes,
   live reading of `turns`, `context`, `web` and
   `default_position_variables`, and `restart.needed`. `saveBackendsConfig`
   moves to the same writer.
4. **Safe restart:** the drain in the scheduler, `POST /office/restart`, the
   three ways back up, `office restart`, and the two events.
5. **Message templates API.**
6. **Web pages:** backends, templates, settings.
7. **Connect a provider:** presets in `core`, `backend connect`, the web flow
   and the first-run inbox.

Steps 1–5 are daemon and CLI only, and each updates `docs/api.md`,
`docs/cli.md` and `docs/events.md`.

## Still open

1. ~~Should the file-only settings ever be editable from a client?~~ Yes, by
   an `admin`, with a confirmation (above); `server` on trial.
2. ~~Should a pasted key go into `~/.ai-office/environment` instead of
   `backends.yaml`?~~ Neither: it goes into `secrets.yaml`, `0600`, read when
   used (see "Where keys are kept").
3. ~~Does a restart started from `office start` need a supervisor process
   of its own?~~ No: the daemon restarts the office in its own process.
