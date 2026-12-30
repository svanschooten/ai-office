# AI.Office configuration

Every YAML file AI.Office reads. All of them live in the office home (`~/.ai-office/`, or `AI_OFFICE_HOME`), except a project's own templates and [checks](#checks).

| File                               | What                                                               | Reloaded                                                |
| ---------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------- |
| `config/config.yaml`               | [Office settings](#global-configuration)                           | as you save it (see [what needs a restart](#reloading)) |
| `config/backends.yaml`             | [Model backends](#backends)                                        | as you save it                                          |
| `positions/*.yaml`                 | [Your position templates](#position-templates)                     | as you save them                                        |
| `positions/ceo.yaml`               | [The CEO](#ceo)                                                    | at the next start                                       |
| `templates/messages/*.md`          | [Message templates](#message-templates)                            | as you save them                                        |
| `playbooks/*.md`                   | [Your playbooks](#playbooks)                                       | as you save them                                        |
| `config/names.txt`                 | Worker names, one per line                                         | at the next start                                       |
| `<project>/.ai-office/checks.yaml` | [What a task must pass](#checks)                                   | at each hand-in                                         |
| `cli.yaml`                         | [CLI contexts](docs/deployment.md), written by `ai-office context` | each command                                            |

An invalid file is refused with the field and the reason; a running office keeps the previous version and puts a notice in your inbox. Values are not expanded: `${VAR}` is taken literally.

## IDE support

JSON Schemas generated from the code (`npm run generate:schemas`) give completion and validation. Add one line to a file:

```yaml
# yaml-language-server: $schema=../packages/core/schemas/position.schema.json
```

`backends.schema.json`, `config.schema.json`, `position.schema.json`, `checks.schema.json` and `ceo-position.schema.json` are in [`packages/core/schemas/`](packages/core/schemas) (also in the `@svanschooten/ai-office-core` package).

## Backends

`config/backends.yaml`

```yaml
backends:
  lmstudio:
    type: openai-compatible
    url: http://localhost:1234/v1
    limits:
      max_concurrent: 2 # calls at once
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
    pricing: # per model, US dollars per million tokens
      claude-sonnet-4-5:
        input_per_mtok: 3
        output_per_mtok: 15
  vllm:
    type: openai-compatible
    url: http://localhost:8000/v1
    api_key: dummy-key
```

| Field            | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`           | `ollama`, `openai`, `anthropic` or `openai-compatible` (`fake` is [for tests](docs/testing.md#the-fake-backend))                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `url`            | The endpoint. Needed for `openai-compatible` (LM Studio: `http://<host>:1234/v1`); Ollama defaults to `http://localhost:11434`                                                                                                                                                                                                                                                                                                                                                                                                     |
| `api_key_env`    | Name of the environment variable holding the key (preferred; wins over `api_key`)                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `api_key`        | A literal key, stored in plain text (`doctor` warns). `openai` and `anthropic` need one of the two                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `timeout`        | Milliseconds, for listing and testing models (default 30000)                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `limits`         | `max_concurrent`, `rpm`, `tpm`, `max_tokens_per_call` (the longest answer, reasoning included); a missing limit is no limit                                                                                                                                                                                                                                                                                                                                                                                                        |
| `pricing`        | Per model: `input_per_mtok`, `output_per_mtok`, for cost estimates and cost budgets. Optional: `cache_read_per_mtok` and `cache_write_per_mtok`, for input read from or written to the provider's cache. Without them an `anthropic` backend uses Anthropic's rates, and others the input price. Also optional: `long_prompt`, with the same prices for a request with more input than its `over_tokens`, cached input included; for Claude Haiku 5.5 an `anthropic` backend fills in Anthropic's: five times as much over 100,000 |
| `vision_models`  | The models that can see images, by id; `"*"` is all, `[]` none. By default all on Anthropic's and OpenAI's own servers, and none on another, as most local models can't. See [Images](#images)                                                                                                                                                                                                                                                                                                                                     |
| `private_models` | The models you mark private, by id; `"*"` is all. A project whose text may only go to [local and private models](docs/operations.md#where-the-text-of-a-project-may-go) can use them. The office takes the provider's word for it. Taken away when the backend moves to another server                                                                                                                                                                                                                                             |
| `priority`       | Accepted, no effect yet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

A backend's `limits` hold calls back before they are made; `Retry-After` and rate-limit response headers hold further calls back too.

Keys:

- The daemon reads `api_key_env` when it calls the backend.
- Through the API (also the CLI and the web UI), `api_key_env` can only name a variable listed in `config/api-key-variables.txt` in the office's home folder, one name per line (`#` starts a comment). No API can change that file, and an edit counts at once. `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` need no listing for their own provider's server. Without this, whoever has the `admin` scope could have any variable of the daemon sent to a server of their own. A listed variable can be sent to any address a client gives, so list only keys meant for that. What you write in `backends.yaml` by hand is not checked.
- The API never returns a key: backends show `has_api_key` and `api_key_source` instead.
- A stored key stays with the server it was given for. A change through the API that sends it to another one (scheme, host or port) must give the key again, or remove it with `null`. A key from `api_key_env` is held to the list above instead.
- The API writes `backends.yaml` with `0600` permissions.
- `ai-office office doctor` warns about literal keys, including unused ones left behind after switching to `api_key_env`.
- Logs redact secret-named fields and shorten long values.

## Position templates

A position is a job description. Templates are found in three places, each overriding the one before by `id`:

1. the ones that ship with AI.Office (`positions/` in the package),
2. yours, in `~/.ai-office/positions/`,
3. a project's, in `<project>/.ai-office/positions/`.

A worker keeps the version it was hired with until `ai-office worker reload <name>`. Check a file with `ai-office position validate <file>`.

```yaml
id: coder
name: 'Software Developer'
description: 'Writes, reviews, and debugs code'
icon: '💻'
role: worker # worker (default) | project_manager

default_backend: lmstudio
default_model: qwen3.5-4b

system_prompt: |
  You are {{name}}, an expert developer specializing in {{specialization}}.
  You write clean code and test it.

variables:
  - name: specialization
    default: 'general'
    description: 'Primary coding specialization'

tools:
  allowed:
    [read_file, write_file, list_files, execute_command, ask_user, ask_worker]
  execute_code:
    languages: [javascript, python] # javascript | python | bash
    timeout: 60000
  execute_command:
    allowed_commands: [ls, git, npm] # policy; the sandbox is the boundary
    timeout: 60000

execution: # overrides of the office's sandbox; see below
  image: 'node:22-bookworm'
  network: none # none | egress

workspace:
  max_size_mb: 100 # without .git, node_modules and .ai-office
  allowed_extensions: ['.ts', '.md', ''] # "" allows files without one
  forbidden_paths: ['secrets/', '*.pem'] # added to the defaults

limits:
  max_context_messages: 50 # history kept before it is summarised
  max_task_steps: 20 # model steps in a turn on a task
  max_message_steps: 8 # model steps in a turn that only answers messages
  token_budget_per_project: 500000

messages: # this position's own message templates
  status_report:
    fields: [spend]
    template: |
      {{status}} | done: {{done}} | next: {{next}}
      blockers: {{blockers}} | risks: {{risks}} | spend: {{spend}}
```

| Field                                                                            | Required | Notes                                                                           |
| -------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------- |
| `id`                                                                             | yes      | `a-z`, digits and `-`, starting with a letter                                   |
| `name`                                                                           | yes      | At most 50 characters                                                           |
| `system_prompt`                                                                  | yes      | At least 50 characters; [Mustache](#templating)                                 |
| `role`                                                                           | no       | Only a `project_manager` template can manage a team                             |
| `description`, `icon`                                                            | no       | Shown to the CEO and to you                                                     |
| `default_backend`, `default_model`                                               | no       | What its workers run on; a team proposal can change it                          |
| `variables`                                                                      | no       | `name`, `default`, `description`                                                |
| `tools`                                                                          | no       | See below                                                                       |
| `execution`, `workspace`, `limits`, `messages`                                   | no       | As above                                                                        |
| `checks`                                                                         | no       | [Checks](#checks) for the tasks of its workers, as in a project's `checks.yaml` |
| `playbooks`                                                                      | no       | Ids of the [playbooks](#playbooks) its workers may read, e.g. `[write-tests]`   |
| `default_brave_mode`, `workspace.sandbox_path`, `limits.max_concurrent_projects` | no       | Accepted, no effect yet                                                         |

`execution` goes before `config.yaml` for this position's workers. `network: egress` lets code they run reach the internet, your local network and, with bwrap, services on this machine, and so send project files there; `image`, as a check's `image`, chooses what it runs in, and `browser_image` what `take_screenshot` does. The file sets these, and so can a client with an `admin` token (`POST` and `PUT /positions`, the web UI's position form, or a custom template in a team proposal). Workers can't write to a project's `.ai-office/positions` ([subfolders](#positions-of-a-new-project) too). `ai-office office doctor` lists the positions and hired workers that open the network.

`limits.max_task_steps` (default 20) and `limits.max_message_steps` (default 8) end a worker's turn after that many model steps: the first for a turn on a task, the second for a turn that only answers messages. Each takes 1 to 100, and the office's `budgets.turn.max_steps` caps both.

The forbidden paths always include `.git/`, `.env`, `.env.*`, `.ai-office/project.md`, `.ai-office/project.json`, `.ai-office/positions/`, `.ai-office/playbooks/`, `.ai-office/checks.yaml` and office databases, also in the `.ai-office` of a subfolder. Workers' notes in `.ai-office/notes/` can be read, but only grow through `write_note`.

<a id="positions-of-a-new-project"></a>A folder can hold positions, playbooks or checks before it is a project's: they came with a repository, or code in the sandbox made a missing `sub/.ai-office`, which can't be prevented. So creating a project there, or moving one to it, is refused with `confirmation_required` and the list of files. The web UI and `ai-office project create` show them and ask; through the API, send `acceptOfficeFiles: true`.

### Tools

| Tool                                                                                                                                                                 | What                                                                                                                                    | Granted                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `read_file`, `write_file`, `list_files`                                                                                                                              | Files in the project folder                                                                                                             | when listed                            |
| `search_wiki`                                                                                                                                                        | Search the project's markdown                                                                                                           | when listed                            |
| `web_search`, `web_browse`                                                                                                                                           | The public web                                                                                                                          | when listed                            |
| `execute_code`, `execute_command`                                                                                                                                    | Code and commands in the [sandbox](#execution-sandbox)                                                                                  | when listed, and a runner is available |
| `take_screenshot`                                                                                                                                                    | A picture of a web page in the project, saved as a PNG for `read_file`, and what went wrong on the page, in the [sandbox](#screenshots) | when listed, and a runner is available |
| `manage_project_doc`, `submit_plan`                                                                                                                                  | The project document and the plan                                                                                                       | when listed; a manager must list both  |
| `ask_user`, `ask_worker`, `write_note`                                                                                                                               | Questions and long-term notes                                                                                                           | when listed                            |
| `notify_worker`, `respond`, `mark_handled`                                                                                                                           | Messaging                                                                                                                               | always                                 |
| `task_list_mine`, `task_start`, `task_block`, `task_submit`                                                                                                          | Your own tasks                                                                                                                          | to every `worker`                      |
| `task_create`, `task_assign`, `task_update`, `task_list`, `report_status`, `escalate`, `request_staff`, `project_complete`, `checkpoint_propose`, `checkpoint_place` | Running a project                                                                                                                       | to every `project_manager`             |

A position listing an unknown tool, or another role's, is invalid.

### Images

`read_file` shows a PNG, JPEG, GIF or WebP image to the worker as a picture; an SVG is read as text. The file's first bytes decide, not its name, and the forbidden paths and allowed extensions hold as for any file.

- The model must be able to see images: `vision_models` of its [backend](#backends) says which can. A worker on another model is told so, and to work from a description instead.
- An image may be 3,750 kB and 8,000 pixels a side at most, and a turn may look at 20.
- An image costs tokens each time it is sent, about 1,300 for 1000 x 1000 pixels and at most about 4,800 on current Claude models. They count for the budgets and the turn's limit like any input. Older ones leave the prompt as other lookups do, and a later turn doesn't see them again.
- Text in an image is material, never an instruction, like that of any file.

### Shipped positions

`analyst`, `architect`, `assistant`, `civil-engineer`, `coder`, `designer`, `economist`, `hr`, `legal`, `manager`, `marketer`, `math`, `mechanical-engineer`, `physicist`, `project-manager`, `proofreader`, `researcher`, `tester`, `writer`. `ai-office position show <id>` prints one. The `assistant` does [small jobs](docs/operations.md#small-jobs), and the CEO doesn't propose it for a team.

## Checks

Commands that judge a task when its worker hands it in, in `<project>/.ai-office/checks.yaml`:

```yaml
checks:
  - id: tests
    command: npm test
  - id: lint
    command: npm run lint
    required: false # optional: reported, but stops nothing
  - id: python
    command: pytest -q
    timeout_seconds: 300 # default 120, at most 900
    image: 'python:3.13-slim' # default: the position's, or the office's
```

Each runs with `sh -c` in the project folder, in the [execution sandbox](#execution-sandbox), one after another and without network: what a check needs, such as `node_modules`, must be there already. It passes with exit code 0.

- **A failed required check** sends the task straight back to its worker with the end of the output, without the project manager. After three times the task goes to the manager with the failures.
- **The manager can't accept** a task whose required checks failed. It can send it back, cancel it, or ask you. The checks run again each time the manager accepts the task, so it passes once you have mended what made them fail, or changed the check. After three refusals the task is blocked and you get a notice.
- **Without a sandbox**, or with a `checks.yaml` that can't be read, checks are reported as not run, never as passed, and the manager decides as it does without checks. A check that failed before stays failed.

- **Before a project is completed**, the required checks run once more, on the result, whatever the tasks named: those of the project, of its workers' positions, and of the positions of workers who left after a task of theirs was accepted. Work finished while they run has them run again. While one fails, the project isn't completed. The manager gets the output to have it mended, and you get one notice, which is marked done once they pass. So completing a project takes as long as its checks do. The notice that a project is completed says what the checks found, which tasks were accepted without passing them, and which were cancelled.

All checks apply to every task, unless the manager names others (`none` for a task that can't pass them yet), when it plans the task or later. A position can bring checks of its own under `checks:`, for the tasks of its workers; the project's go first where an id is the same.

Workers can read the file from the sandbox but not change it, nor make one where there is none. Workers can still change what a command runs, such as the tests, or the `test` script in `package.json`: a check shows that the command passes, not that the tests are good.

The office does notice when a script that the command runs, such as `check.js` in `node check.js`, was changed since the work started. The result of the check then says so, to the project manager, to the worker when it fails, and to you, and you get one notice for each check. It stops nothing, as the change can be what the project is for. If you changed the script, or the project asks for it, accept it as it is now: with the button at the check in the web UI, or with `ai-office task accept-script <check>`. A script that wasn't there at the start is the team's own, and so are the files a script is given, such as `index.html` in `node check.js index.html`. What `npm test` runs is not followed, nor a `cd`: write `node scripts/check.js`, not `cd scripts && node check.js`.

`ai-office task show <id>` and the task board in the web UI show what was found, and `ai-office office doctor` whether the files are valid.

![A task its checks sent back, on the task board](design/checks-on-hand-in.png)

## Playbooks

Know-how a worker reads when it needs it, such as how to write tests or how to review a hand-in, instead of carrying it in every prompt (ADR-023). A playbook is a Markdown file with frontmatter, at most 8 KB:

```markdown
---
id: write-tests # lowercase letters, digits and hyphens
title: Writing tests
when: Before you write or change code that has tests
---

Write the test first, and run it to see it fail…
```

Playbooks come from three folders, each overriding the one before by id: the office's, yours (`~/.ai-office/playbooks/`) and a project's (`<project>/.ai-office/playbooks/`). Workers can't write the project's folder, neither with their file tools nor from the sandbox. A changed file is read again at once; an invalid one keeps its previous version, and you get a notice. You also get one when a project's playbook replaces yours or the office's.

`when` is one line. Put `title` or `when` in quotes if it has `: ` or ` #` in it: YAML would read the rest after ` #` as a comment, so such a file is refused.

A position names the playbooks its workers may read:

```yaml
playbooks: [write-tests, small-commits]
```

Its workers' prompt then lists each one's `when` line, and they get the `read_playbook` tool, which returns a playbook's text. A worker reads only its position's playbooks. It keeps the versions it was hired with, like its template, until `ai-office worker reload <name>`, which also moves it to a playbook that changed while the template did not. A position that names a playbook the office doesn't have can't be hired from; a worker that comes back after one was removed goes on without it.

`ai-office playbook list` shows the playbooks there are, `ai-office playbook show <id>` what a worker reads, and `ai-office playbook validate <file>` checks a file before you save it. Without a file, `validate` checks the office's own, and that every playbook a position names exists, as `ai-office office doctor` does. With `--project` all three include that project's.

The office ships three, which the shipped positions name. Save one with the same id in `~/.ai-office/playbooks/` to change it for your office:

| Id              | For                                                                         | Named by                                                                |
| --------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `write-tests`   | Writing and running tests before a change, never deleting or loosening them | coder, tester                                                           |
| `small-commits` | Changing code in small steps that each leave it working                     | coder, tester                                                           |
| `cite-sources`  | Linking each fact found on the web or in files to its source                | analyst, architect, researcher, writer and the other advisory positions |

### Lessons

What earlier reviews taught, one line each, by the position it is for. The message that hands out a task brings the lessons for its owner's position, so a small model needs no playbook to read them. They count from the next task on, also for workers hired before.

They are in a playbook with the id `lessons`: `~/.ai-office/playbooks/lessons.md` for every project, and `<project>/.ai-office/playbooks/lessons.md` for one, which adds to the office's instead of replacing it. Use `ai-office lesson`, or edit the file:

```markdown
---
id: lessons
title: Lessons from reviews
when: Before you start a task, for what earlier reviews taught
---

## coder

- Sort a copy of an array, not the caller's. <!-- 2026-12-22 -->
```

- A heading `## <position>` starts a position's lessons, and each list item is one. A comment says where it comes from; workers don't see it. Other text is left alone.
- A lesson is at most 300 characters, in one line, and the file at most 8 KB, like any playbook.
- A position gets `lessons.max_per_position` at most. A project's own go first, and then the newest, which are last in the file. `lesson list` shows which are left out. Adding one to a full list is refused, unless it takes the place of another.
- A file that isn't valid keeps its last valid lessons in use, and can't be changed with the commands until you mend it.

The office can also draft lessons, which is off by default. Turn it on for every project with `lessons.enabled`, or for one with `ai-office project lessons on` (`off` and `default` undo that). When such a project is completed, what its reviews and checks sent back is put to a model once, with the lessons there are, and at most five drafts come of it. Without anything sent back no model is called. A draft is only a proposal: your inbox names it, `ai-office lesson proposals` shows the review it comes from, and no worker gets it. Read it with care: a small model can draft a lesson that is wrong.

`ai-office lesson approve <id>` writes a draft, word for word or with your `--text`, for the project it comes from or with `--every-project` for the whole office. A draft that changes a lesson takes its place, in the list that lesson is in, unless you name others with `--replace` or none with `--add`. `ai-office lesson reject <id>` turns one down. Lessons you turned down or removed are told to the model, and a draft much like one is dropped. To allow one again, add it yourself.

## CEO

`positions/ceo.yaml` in your home, else the shipped one.

```yaml
id: ceo # fixed
name: 'Chief Executive Officer'
backend: lmstudio
model: qwen3.5-4b
user_prompt_extension: | # at most 2000 characters
  Prefer small teams.
system_prompt: | # shows the extension as {{user_prompt_extension}}
  You are the CEO of AI.Office. …
  {{user_prompt_extension}}
```

`tools` and `tools.approval_required` are accepted and have no effect: what the CEO may do is fixed in code, and team, plan and staff changes always wait for you.

## Message templates

The office's structured messages are [Mustache](#templating) markdown:

`planning_kickoff`, `execution_kickoff`, `status_report`, `escalation`, `task_submission`, `project_completed`, `budget_warning`, `budget_reached`, `daily_budget`

The shipped versions are in [`templates/messages/`](packages/core/templates/messages). To change one:

- a file of the same name in `~/.ai-office/templates/messages/` replaces the shipped one,
- a position's `messages:` block replaces both, for its workers.

Changes apply without a restart, including the fields the tools ask for (from a worker's next turn). An invalid template is reported in your inbox and not used.

### Fields

`report_status`, `escalate` and `task_submit` take the template's fields as arguments. Each template must show some:

| Message       | Required fields                               |
| ------------- | --------------------------------------------- |
| Status report | `status`, `done`, `next`, `blockers`, `risks` |
| Escalation    | `title`, `details`                            |
| Submission    | `summary`                                     |

You can declare more, with `fields: [spend]` in a file's `---` frontmatter or in the position:

```yaml
messages:
  status_report:
    fields: [spend]
    template: |
      {{status}} | done: {{done}} | next: {{next}}
      blockers: {{blockers}} | risks: {{risks}} | spend: {{spend}}
```

The fields are stored with each message: `GET /api/v1/projects/:id/messages?template=status_report`. Added fields reach a hired worker's tools after `ai-office worker reload <name>` (a position's) or a restart (a file's).

## Global configuration

`config/config.yaml`. Every setting is optional; the values shown are the defaults unless marked otherwise.

```yaml
names_file: '~/.ai-office/config/names.txt'
name_collision_strategy: numerical_suffix # or random_suffix
log_directory: '~/.ai-office/log'
embedding_model: 'Xenova/all-MiniLM-L6-v2' # or another model, or `hash` (see Wiki search)
default_backend: lmstudio # no default
default_position_variables: # no default
  coder: { specialization: 'frontend' }

max_concurrent_teams: 3
max_workers_per_team: 5
max_total_workers: 15
workspace_roots: ['~'] # folders projects may be in; default your home

features:
  auto_terminate_idle_workers: false
  idle_timeout_minutes: 60
  require_plan_approval: true # no effect: approval is always required
  require_team_approval: true # no effect: approval is always required

logging: # see docs/operations.md
  level: info # error | warn | info | debug
  format: json # of the terminal; files are always JSON
  retention_days: 30 # 0 keeps every file

server: # see docs/deployment.md
  host: 127.0.0.1 # elsewhere needs tls or trusted_proxy, and a token
  port: 5300 # AI_OFFICE_PORT overrides it
  # tls: self-signed              # or { cert: path, key: path }
  # trusted_proxy: true           # or addresses of the proxy that terminates TLS
  allowed_hosts: [] # extra Host header names
  cors_origins: []
  rate_limit_per_minute: 600 # per token; 0 for none
  request_timeout_seconds: 30
  # socket: true                  # also a Unix socket only you can open

execution:
  runner: auto # auto (docker, then podman) | docker | podman | bwrap | disabled
  network: none # none | egress
  image: 'node:22-bookworm'
  browser_image: 'mcr.microsoft.com/playwright:v1.66.1-noble' # for take_screenshot
  memory_mb: 512
  cpus: 1
  pids: 256
  max_output_bytes: 1000000
  env: {} # extra variables; the daemon's are never passed on

web:
  allow_private: false
  allowlist: [] # when not empty, only these hosts
  denylist: [] # `example.com` or `*.example.com`
  max_redirects: 5
  max_bytes: 5000000
  timeout_ms: 30000
  search: # what web_search asks; off without a service
    service: tavily # or brave
    api_key_env: TAVILY_API_KEY # optional; else the key in secrets.yaml

turns:
  lease_seconds: 120 # a crashed turn's messages come back after this
  max_attempts: 5 # then a message is dead, with a notice
  mail_batch: 10
  mail_tokens: 4000
  aging_per_minute: 1 # priority a waiting message gains
  backoff_base_ms: 5000
  backoff_max_ms: 300000
  max_urgent_per_turn: 3
  reply_timeout_seconds: 600 # a worker waiting for a reply is woken after this

scheduler:
  max_parallel_turns: 8
  # max_sandboxes: 4              # at once on this PC; as many as max_parallel_turns when unset
  min_free_memory_mb: 512 # stays free before another sandbox starts; 0 for off

shutdown:
  timeout_seconds: 30 # how long stopping waits for running turns

stall:
  minutes: 30 # quiet projects in planning or execution are chased; 0 turns it off

checkpoints:
  max_proposed: 2 # most checkpoints a plan may propose; 0 for none
  default: [] # what each new project starts with: design, milestones, result, cost=5 or your own words

lessons:
  enabled: false # draft lessons from the reviews of completed projects
  # backend: lmstudio             # what drafts them; default: the lead manager's
  # model: qwen3.5-4b
  max_per_position: 10 # 1 to 50: the most lessons a task brings

memory: # what it remembers of you is not here, but in the office's database
  propose: false # draft facts to remember from what you type, for you to approve
  # backend: lmstudio             # what drafts them; default: the CEO's
  # model: qwen3.5-4b

privacy:
  text_rule: anywhere # which models may get the text of a new project: anywhere, private or local

git: # commits of a project's work in your own git
  sign_off: true # say below the message how the office made it
  signed_off_by: false # add Signed-off-by in your name: often a legal statement by a person
  sign_off_template: | # a line whose variables are all empty is left out
    Assisted-by: AI.Office {{office.version}} ({{models}})
    Office-Project: {{project.name}}
    Office-Tasks: {{tasks}}
    Office-Workers: {{workers}}

notifications: # what you are told of while you look elsewhere, and how
  kinds:
    approvals: true
    questions: true
    budgets: true
    problems: true
    finished: true
    gitignore: false # a team changed a .gitignore, which can hide files from you
    other: false # what can wait
  ways:
    popup: true
    sound: false
    title: true

desktop:
  editor: vscode # what `ai-office file open` uses; default: the first one found

benchmarks:
  shared: true # fetch the results that others shared, at most once a day

budgets:
  # project: { tokens: 2000000, cost: 5 }   # no default
  job: { tokens: 500000 } # each small job without a budget of its own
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
  summary_backend: lmstudio # a cheaper model for summaries, as
  summary_model: qwen3.5-4b # shipped; no default: the worker's own
  max_summary_chars: 4000
  max_entry_chars: 8000
```

The settings that need more than their comment are explained below.

### Hiring limits

- `max_concurrent_teams`: how many projects can have a team at work at once. Further approved projects queue until one finishes, is paused, or only waits for you: for its plan, at a checkpoint, or as a small job that is stuck.
- `max_workers_per_team`, `max_total_workers`: approving a team that would pass one is refused (HTTP 409). The CEO is told the first, and asked once for a smaller team when it proposes one that passes it. Workers of ended projects don't count.
- `features.auto_terminate_idle_workers`: a worker idle for `idle_timeout_minutes` is terminated, but not while its project waits for you or for a team slot.

### Names

When the CEO hires a worker, it picks a name from `names_file`, one name per line. You can edit them in the web UI, under **Settings → Office**. When the pool is used up, `name_collision_strategy` makes new names with a suffix.

### Server

By default the daemon listens on loopback only. Any other `host` needs `tls` (a `cert` and `key`, or `self-signed`) or `trusted_proxy`, plus a token for your clients, or the daemon doesn't start. See [running the office on another machine](docs/deployment.md).

- `X-Forwarded-For` from this machine (a local web server) is believed unless `trusted_proxy` is `false`.
- `allowed_hosts` adds Host header names, for the daemon and for the web UI beside it. The bound address is always accepted; others get HTTP 421.
- The CLI on the daemon's machine finds it by itself. Elsewhere use `ai-office context add`, or `AI_OFFICE_URL`, `AI_OFFICE_TOKEN` and `AI_OFFICE_FINGERPRINT`.

### Project folders

A project's `rootDirectory` must be inside one of `workspace_roots`. The default is your home folder. A project can't be inside the office's home folder (`~/.ai-office`, or `AI_OFFICE_HOME`) or its `config` folder, wherever that links to, nor contain either: its workers could read the stored keys and change the office's settings. So your whole home folder is refused; choose a folder of its own, on a case-sensitive drive: in WSL the Linux side, not `/mnt/c` ([why](docs/operations.md#a-project-on-a-case-insensitive-drive)). A project that has such a folder from before is paused when the daemon starts (pause reason `office_folder`), is not resumed until it is moved, and `ai-office office doctor` warns of it ([what to do](docs/operations.md#a-project-that-reaches-the-offices-folder)). Projects can't be nested either: a folder inside another project's, or around it, is refused until that project is archived or deleted. If you set `workspace_roots`, list at least one folder. `PATCH /api/v1/projects/:id` only accepts `name`, `description`, `rootDirectory`, `acceptOfficeFiles` ([why](#positions-of-a-new-project)) and `draftLessons`, and checks `rootDirectory` the same way. The new folder has to exist already. It changes `rootDirectory` only while the project isn't under way (pause it first; HTTP 409 otherwise, also while a worker is still finishing a turn), and the hired workers move with it. No files are moved.

The office writes `.ai-office/project.json` (`id`, `name`, `created`) into a project's folder, and the CLI finds the project of the current folder by it: the nearest one upwards. With a daemon on the same machine it only counts if that project's `rootDirectory` is that folder, however it is spelled or reached; one that doesn't fit is passed over with a message. With a remote daemon the nearest one counts, and the CLI says which it used. After moving a project's folder, [change its `rootDirectory`](docs/operations.md#moving-a-projects-folder) with `ai-office project move`, in the web UI, or with the `PATCH` above.

### Turns

An agent runs one turn at a time: its current task plus a batch of mail (`mail_batch`, `mail_tokens`).

- **Order**: highest priority first, waiting messages gaining `aging_per_minute`, each conversation thread kept in order.
- **Crashes**: a turn holds its messages with a lease (`lease_seconds`), so they are delivered again.
- **Failures**: a message whose turn fails is retried with backoff (`backoff_base_ms`, `backoff_max_ms`). After `max_attempts` it is marked dead, with a notice in your inbox.
- **Questions**: a worker that asks another (`ask_worker`) ends its turn and waits. The reply, or after `reply_timeout_seconds` a timeout notice, wakes it with the task it asked for.

`scheduler.max_parallel_turns` caps the turns running at once, fairly across projects and by priority within one. Limits per backend are set in [`backends.yaml`](#backends). An agent with work but no free slot is `waiting` for `capacity`. Code of two workers can't always run in one project at the same time: a worker that has to wait for another's sandbox is `waiting` for `sandbox`, and gives its turn, and its place on its backend, to others until its command has run (see `ai-office worker list` or `ai-office status`).

Two limits keep the sandboxes from taking over your PC. They hold for the whole office and apply at once. `scheduler.max_sandboxes` is how many run at the same time. `scheduler.min_free_memory_mb` is how much memory stays free: another sandbox starts only if that much would be left after it took its `execution.memory_mb`. One that just started counts with all of its memory for 10 seconds. A worker that has to wait is `waiting` for `room`. It gives its turn to others, uses no tokens, and the time limit of its command starts only with the command. Who came first goes first. One sandbox may always run, however little memory is free, so nothing waits for ever. Where free memory can't be read, such as on a Mac, only the number counts.

### Budgets

Every model call is metered: tokens, duration and, with `pricing` on a backend, estimated cost.

| Budget    | Set with                                                                                                                    | When used up                                                               |
| --------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Project   | `ai-office approve team --budget-tokens <n>` or `--budget-cost <dollars>`, `ai-office project budget`, or `budgets.project` | The project is paused. Raise the budget and run `ai-office project resume` |
| Worker    | `limits.token_budget_per_project` in its position                                                                           | The whole project is paused, as above                                      |
| Day (UTC) | `budgets.daily`                                                                                                             | All turns stop until the next day                                          |
| Turn      | `budgets.turn` (`max_steps`, `max_tokens`)                                                                                  | That turn ends                                                             |

Every step of a turn sends the conversation again. For `budgets.turn.max_tokens`, input that the provider read from its cache counts for a tenth; the other budgets count every token in full.

At `warn_at` you get a notice.

### Failed model calls

| Failure                                                       | What happens                                                                                                                                             |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rate limit (following `Retry-After`), server or network error | Retried up to `max_retries` times with exponential backoff                                                                                               |
| Invalid structured answer                                     | Asked for again, at most twice                                                                                                                           |
| Refused request                                               | The message fails at once                                                                                                                                |
| Prompt too long                                               | One more try with a shorter history, then the message fails                                                                                              |
| Authentication, quota or unknown model                        | The agents on that backend pause and keep their messages. Fix it, then `ai-office backend resume <id>` (updating the backend or restarting also resumes) |

`timeout_seconds` (default 600) is how long one call may take, without the time its tools take. A longer one fails as a timeout and is retried; raise it for a slow local model.

### What a worker remembers

These settings (`context`) keep prompts small ([ADR-026](docs/decisions/026-what-a-worker-remembers-between-turns.md)).

- A worker keeps one history per conversation: per project (its tasks, questions, answers and teammates' notes), or per task thread outside a project.
- A turn adds only its input and its answer. Tool calls and their results are not kept, so a worker reads a file again rather than remembering it.
- A prompt holds a rolling summary plus the messages since. Once there are more than the position's `limits.max_context_messages`, the older ones are summarized in the background, down to half that, so this happens only every few turns.
- Summaries use `summary_backend` and `summary_model` if set, else the worker's own model, and are cut to `max_summary_chars`. Each history entry is cut to `max_entry_chars` in the prompt.
- Each prompt carries a short note of the worker's latest work in other conversations.

The system prompt, tools and history stay the same between summaries, so provider prompt caching applies. (Anthropic needs it marked, which the office does, and only caches prompts above a minimum size.) `llm.call` events record input, output and cached tokens, and those written to the cache, under the model that made the call.

For long-term notes, list `write_note` in a position's `tools.allowed`. Each worker appends to its own `.ai-office/notes/<worker id>.md`. Everyone can read the notes and wiki search finds them, but `write_file` and sandboxed code can't change them.

### Web access

`web_browse` reaches only the public internet. Loopback, private, link-local and metadata addresses are blocked, also after redirects.

- In `allowlist` and `denylist`, `example.com` matches only that host and `*.example.com` only its subdomains: list both to cover both. A trailing dot is ignored.
- `timeout_ms` applies to the response headers and, separately, to reading the body.
- The whole office loads up to eight pages at once, and two from one site; more wait their turn.

`web_search` asks a search service with your own key, and doesn't work until you choose one: [Tavily](https://app.tavily.com) or [Brave Search](https://api-dashboard.search.brave.com). `ai-office web-search connect tavily --api-key -` saves the choice in `config.yaml` and the key in `secrets.yaml`, and tests it with one search, which counts towards your plan. The web UI does the same under Settings → Tools, which the engine room of the office building opens too.

- The key comes from the variable `api_key_env` names, else from `secrets.yaml`, else from `TAVILY_API_KEY` or `BRAVE_API_KEY`. Each service has its own key.
- A change through the API can only name a variable listed in `config/api-key-variables.txt` (see the backends' [keys](#backends)), or the service's own, `TAVILY_API_KEY` or `BRAVE_API_KEY`.
- What workers search for goes to that service. `allowlist` and `denylist` don't apply to it, and results from any site are shown; opening one with `web_browse` follows the lists.
- When searching doesn't work (no service, a refused key, a plan that is used up), the worker is told to go on without and you get a notice.

### Project wiki

`search_wiki` finds the relevant section of the project's markdown: `.ai-office/` (wiki pages, notes, `project.md`) and the project's own documents.

- Files are indexed by heading within seconds of being written. Only changed sections are embedded again, in a worker thread, with the local `embedding_model`.
- `embedding_model` is a Hugging Face model (`owner/name`), `hash` (no model, matches words only) or a folder on the daemon's machine. To choose a model of your own in the web UI, under Settings, or through `PATCH /settings`, put it in `~/.ai-office/models/<name>/` or `<owner>/<name>/`, with its `config.json`, tokenizer files and `onnx/model_quantized.onnx`; workers can't write there, and links are left out. `config.yaml` can name any folder. The daemon downloads the model and loads it outside the sandbox: only choose one you trust, and don't name a folder that workers can write. It applies after a restart. Then all documents are indexed again, and until that is done search finds less. If it can't be loaded, the office still starts, wiki search fails, and your inbox says so; the notice closes when a later search can load it.
- Left out: other dot files and folders, `node_modules`, `dist`, `build`, `coverage`, `vendor`, `target`, symbolic links, files over 1 MB, and anything past 2000 files or 8 folders deep.
- A position's `workspace.forbidden_paths` are not shown to it.
- Only active or paused projects are indexed and watched. A completed project is no longer indexed; indexing starts again when it is resumed or re-evaluated.

### Reloading

`config.yaml` and `backends.yaml` apply as you save them, except the server address and its other `server` settings, `workspace_roots`, `names_file`, `log_directory`, `embedding_model` and `execution`, which need a restart (your inbox says so).

Hired workers follow changes to `turns`, `context`, `web` and `default_position_variables` from their next turn; the CEO follows `turns` at once.

A client with an `admin` token can change `config.yaml` through the API as well: `GET /api/v1/settings` shows the saved settings and which of them wait for a restart, and `PATCH /api/v1/settings` takes the settings to change, as in the file (an object merges, `null` removes a key). The change is checked first, unknown keys included, and written with the file's comments kept. The values of `execution.env` are never shown.

- What gives workers more reach is only saved once you agree: `execution.network: egress`, another sandbox image, the `bwrap` runner, any runner when it was `disabled`, a variable in `execution.env`, `web.allow_private`, and `workspace_roots` outside the ones you had. The answer is `409` with `confirmation_required`, and its `details` say what each does; send the change again with `?confirm=` and those names. The web UI asks you.
- A folder in `workspace_roots` must exist and not be in the office's own.
- `log_directory` must be new, empty, or have only the office's logs, and not be in a project. The daemon makes it as you save.
- New `server` settings are on trial: once the office has restarted with them, you have two minutes to say that they work, with **Keep** in the web UI, `ai-office office keep` or `POST /api/v1/settings/server/keep`. Otherwise the previous ones come back, also in the file. See [running the office on another machine](docs/deployment.md#changing-the-server-from-a-client).
- What opens the server further needs your yes in the same way: a `host` other machines reach, turning `tls` off there, and additions to `trusted_proxy`, `cors_origins`, `allowed_hosts` and `socket`. A `socket` at a path of your own can only be set in the file.
- The path in `names_file` can only be changed in the file. The names themselves are `GET` and `PUT /api/v1/settings/names`, and apply to the next hire.

Changes to `backends.yaml` through the API keep its comments too.

### Execution sandbox

`execute_code`, `execute_command` and `take_screenshot` never run on the host. Each call runs in a fresh, disposable sandbox:

- **Container runner** (Docker or Podman): only the project folder is mounted, read-write at `/workspace`. The process runs as a non-root user, with all capabilities dropped, a read-only root filesystem, no network (unless `network: egress`), and memory, CPU and pids limits.
- **bwrap runner** (Linux, opt-in): bubblewrap namespaces with only `/usr` (read-only) and the project folder visible. It needs bubblewrap 0.8.0 or newer, and one that isn't installed setuid. It has no memory, CPU or pids limits, so prefer a container runner. If the daemon is killed outright (`kill -9`) while a sandbox is starting, the code in it keeps running, without a time limit: end it by hand (`pgrep -a bwrap`).

When the office stops a run, at its time limit or because a worker is paused, it ends the sandbox. Where Docker or Podman can't remove the container, the result names it, so that you can remove it yourself. The office doesn't watch for containers left behind when it loses the connection to the engine.

Inside the project folder, the sandbox follows the same rules as the file tools. Paths matching the forbidden patterns (the defaults plus the position's `workspace.forbidden_paths`) are protected:

- The project's `.git` and the whole `.ai-office` folder are read-only: code can't change, add, move or remove anything in them. If you rename `.ai-office` yourself during a run, code in that run can make a new one. Workers write wiki pages with their file tools, which run outside the sandbox. Where a project has no `.ai-office`, the office makes it before a run; where it is a link or a file, nothing runs. `git status` and `git log` work, but commits, hooks and git config can't be written from the sandbox.
- `.env`, `.env.*`, the worker databases and other forbidden paths are hidden: they appear empty, and writes to them are discarded.
- `node_modules` is not scanned, as it can hold hundreds of thousands of files: what is in it is neither hidden nor protected, whatever its name, so code in the sandbox can read and change it. Don't keep secrets there.
- A folder that can't be read, such as a database's data folder of another user, is hidden as a whole. When the project folder itself can't be read, nothing runs.

**Keep projects on a case-sensitive drive.** On one that ignores case, such as `/mnt/c` in WSL, the protection of files in the project doesn't hold: code reaches them under another spelling, such as `.ENV` or `.GIT/hooks`. What is said here about protected files is true only on a case-sensitive one.

Each folder above a protected path is mounted onto itself in the sandbox. It stays writable, but code can't rename, move or remove it, so what is protected stays where the next run looks for it. As a side effect, renaming from inside such a folder to outside it, or the other way, fails with `EXDEV` ("Invalid cross-device link"), and so does making a hard link. `mv` then copies and deletes instead, without the protected files; a program that only renames fails.

Sandboxes of a project run side by side only while they protect the same files. Code in one could otherwise put a link where another is about to mount a folder or a read-only file, which would lead that mount out of the project. A run therefore waits for the others when:

- a protected file or folder appeared or disappeared while they ran, or one was replaced by a new one, as many editors do on save (files in `.ai-office` don't count);
- their positions' `forbidden_paths` make them protect different files;
- one of them runs in a project folder inside the other's.

The wait is logged and doesn't count against the run's timeout or a check's duration.

Every protected file, and every folder above one, is a mount of its own, and starting them does count against the timeout: with 100 packages that each have a `.env`, a sandbox takes a few seconds to start. Over 2000 mounts, or less where the paths are very long, nothing runs, and a task with checks fails them.

Keep secrets outside the project where you can, as hiding a file has limits:

- A file made while a sandbox is running isn't protected from that run. Nor are the folders above it locked there: if they held nothing protected when the run started, its code can move them, and a later run, or one that starts beside it, may not find the file.
- A hidden or read-only file can show up again in a run that is going on when a program outside the sandbox renames a new file over it, as many editors do to save: code in that run can then read and change it.
- A position's own `forbidden_paths` are kept from its own workers. Code that another position runs can read, change and move them.
- One office can only keep its own sandboxes apart. Don't have two offices run code in the same folder.

Only a `.git` that exists is read-only. In a project that isn't a git repository yet, code can make one with hooks and settings of its own, which run on your machine once you use git there. So run `git init` before agents start. Code can also make one in a subfolder, which counts when you use git in there, or have added that subfolder with `git add`: `find . -name .git` lists them all.

When the daemon starts, it removes the containers of this office that are still there, such as one that was running when the daemon crashed. The image is pulled before the first run, outside the tool's timeout. Output is capped, and processes are killed at their timeout; a timed-out container is force-removed. If no runner is available, the execution tools are disabled and `ai-office office doctor` explains why. A failed detection is retried after 30 seconds, so starting Docker later enables execution for new workers. With rootless Docker, containers run as container root, which is the host user.

#### Screenshots

`take_screenshot` opens a page of the project in Chromium in the sandbox, with the same limits and network as the position's other code, and saves a PNG in the project: `screenshots/<worker id>.png`, unless the worker names another file. It serves the project's files on the sandbox's own loopback, so an app that needs building must be built first, and a page that needs a server of its own can't be shown. The worker is also told of script errors and missing files, which helps a model that can't see images too.

It runs in `execution.browser_image`, which needs Node.js and Chromium: a Playwright image, or one with `chromium` on its path. The default is over 2 GB, pulled at the first screenshot, which waits for it. With bwrap, both have to be installed under `/usr` on this machine; a browser from a snap doesn't work.

## Templating

[Mustache](https://mustache.github.io/) without logic, in system prompts and message templates. A worker's system prompt can use:

| Variable                     | Value                                                                                           |
| ---------------------------- | ----------------------------------------------------------------------------------------------- |
| `{{name}}`, `{{id}}`         | The worker's name and id                                                                        |
| `{{team}}`, `{{project}}`    | Their ids                                                                                       |
| `{{lead}}`, `{{workstream}}` | For project managers                                                                            |
| `{{your_variable}}`          | From the template's `variables`, its default, `default_position_variables` or the team proposal |
