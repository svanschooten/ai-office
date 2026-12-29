# Roadmap

As of 2026-12-29. All phases, 0 to 14, are done, and 0.4.0 is released: it made
the office [easier to start and reach](#easier-to-start-and-reach-research).
Nothing more is planned. What may still come is under
[Optional, for later](#optional-for-later). Every item below ships as its own
pull request.

```mermaid
flowchart LR
  A["0 · Review leftovers"] --> B["1 · Baseline evals"]
  B --> C["2 · Checks on hand-in<br/>ADR-022"]
  B --> D["3 · Untrusted content<br/>ADR-024"]
  C --> E["4 · Playbooks<br/>ADR-023"]
  E --> F["5 · Lessons<br/>ADR-025"]
  A --> G["6 · Settings from clients<br/>ADR-027"]
  A -. done .-> R(("0.2.0 release"))
  F --> H["7 · Review and cleanup"]
  G --> H
  H --> I["8 · The other floors"]
  I --> J(("9 · 0.3.0 release"))
  J --> K["10 · Start and sign in<br/>from the CLI"]
  K --> L["11 · Stay signed in"]
  K --> M["12 · A PC at home"]
  K --> N["13 · First run<br/>in the browser"]
  L --> O(("14 · Docs, website,<br/>0.4.0 release"))
  M --> O
  N --> O
```

What is in each floor of the office building is in
[design/GAME.md](../design/GAME.md). All of them are built.

## Where things stand

- **Done since the review of 2026-12-04:** the web server binding and
  forwarded addresses (#139, #142), the `CEOWorker` and `WorkerInstance`
  splits (#134, #135), structured failure causes (#140), web data loading
  (#141), the daemon image without the web UI (#143), and web page tests
  (#144).
- **Decided:** the web UI and the daemon are hosted separately; the daemon
  is for local development. The office is for one user, and features are made in
  the CLI first (2026-12-28). On Windows the office runs in WSL2; Windows itself
  is not supported for now ([why](#what-breaks-on-windows-itself), 2026-12-29).
- **Still large:** `agents/worker/instance.ts` (1,509 lines),
  `ceo/projects.ts` (1,107) and `runtime/turn-runner.ts` (926), as of
  2026-12-29. Phase 7 split the first, and `ceo/agent.ts` (now 781).

## Ideas taken from ECC

[ECC](https://github.com/affaan-m/ECC) is an MIT-licensed kit of agents,
skills and hooks for coding assistants such as Claude Code. It is not a
runtime like this one, so its ideas are taken, not its code.

| ECC idea | Here | Phase |
|---|---|---|
| Quality gates and verification loops | Checks run in the sandbox when a task is handed in | 2 |
| Memory is "context, not an instruction" | External tool results are marked as data | 3 |
| Skills loaded on demand | Playbooks: a prompt carries their index, a tool their text | 4 |
| Continuous learning, instincts | Lessons from reviews, approved by you | 5 |
| Eval harness | Baseline runs against a real model | 1 |

Left out:

- Host-side hooks: they run shell commands outside the sandbox.
- A large catalogue of agents: positions already cover this, and more prompt
  text hurts small models.
- Cost percentages: they are not measured.

## Phase 0: Review leftovers (done)

Checked against `master` on 2026-12-08. Ticked items name the PR that did
them.

- [x] **5 Scheduler queries.** One database queue for everything, and a query
      per idle agent per wake. First a benchmark at 10, 50 and 200 agents,
      then a read connection or a batched `peek`. Done in #146: one query
      per round finds which agents have work. The read connection came
      later, for the scheduler's look at who has work.
- [x] **6 Global state.** `Logger.configure`, the model-call timeout setter,
      and `api: undefined as unknown as HttpServer` (`composition.ts:341`).
      Pass both through the composition root. Done in #158; `Logger` stays a
      static facade, configured only from the composition root.
- [x] **7 Tool wrapper.** `Record<string, any>` and `error: any`
      (`agents/worker/tool-wrapper.ts:38`). Type it, and log an allow-list of
      error fields. Done in #152.
- [x] **9 CLI coverage.** `packages/cli/src/**` is excluded from coverage.
      Include it with a threshold. (The web page tests are done, in #144.)
      Done in #156, at 80% of lines.
- [x] **10 Contract client.** `fetch-client.ts:190` casts `JSON.parse`;
      requests take no caller signal. Add optional validation and an
      `AbortSignal`. This matters more now that the web UI and the daemon are
      deployed apart. Done in #147.
- [x] **11 Lint budget.** 105 warnings against `--max-warnings 200`. Fix the
      ones in `webTools.ts`, then lower the budget. Done in #149: 73
      warnings, budget 75.
- [x] **12 Legacy code.** Name the release that drops `legacy-import.ts`, in
      `CHANGELOG.md`. Done in #153: removed in 0.3.0.
- [x] **14 `ApiDeps`.** 12 optional fields that exist only for tests. Make
      them required, with a test fixture. Done in #157.
- [x] **15 Worker memory.** Record in `DESIGN.md` that tool results are
      dropped between turns, and why. Done in #150 (ADR-026).
- [x] **16 Step limits.** `task === undefined ? 8 : 20` (`instance.ts:661`).
      Move them to position `limits`, with those defaults. Done in #148:
      `limits.max_task_steps` and `limits.max_message_steps`.

## Phase 1: Baseline evals (done)

The e2e tests use a scripted backend. They prove the office works, not that
it works well. Before changing prompts or reviews, measure.

- [x] An opt-in suite (`npm run eval`) that runs three fixed projects (a small
      library with tests, a document, a mixed task) against a configured
      real backend.
- [x] Per run, from the event log: completed or not, tasks sent back, turns,
      tokens, time and dead messages. Written as JSON under `test-data/evals/`.
- [x] A baseline for `qwen3.5-4b` in LM Studio, committed, so later phases
      can show their effect. One run so far, of 2026-12-10: see
      [tests/eval/baselines](../tests/eval/baselines/README.md).

## Phase 2: Checks on hand-in (ADR-022, done)

- [x] `checks.yaml` schema, loading and validation; added to the forbidden
      paths and to `office doctor`.
- [x] A check runner on the execution service: sequential, with timeouts,
      output tails, and "not run" without a sandbox.
- [x] The board runs checks on `task_submit`, stores the results, bounces
      failed required checks (at most 3 times), and refuses to accept them.
- [x] `task.checks` event, the API and `task show`, and the board in the web
      UI.
- [x] `task_create` takes `checks`; the project manager's prompt mentions
      them.
- [x] An eval run compared with the baseline: the same result, 26 of 27 checks.

## Phase 3: Marking untrusted content (ADR-024, done)

- [x] A `source` field in the tool catalogue for every tool, with a test that
      none is missing.
- [x] The wrapper with escaping, in the tool wrapper. A test that content
      cannot close it.
- [x] One line in the shared system prompt, and in the README's security
      model.

## Phase 4: Playbooks (ADR-023, done)

- [x] Playbook schema, three-layer loading, hot reload and pinned versions,
      reusing the template registry. Positions and playbooks now share one
      layered registry; the versions a worker is pinned to are stored, and
      the pinning itself comes with the next item.
- [x] `playbooks:` in position templates, the prompt index and the
      `read_playbook` tool, with workers pinned to their playbook versions.
- [x] Four shipped playbooks. Move review guidance out of the project
      manager's prompt into `review-submission`.
- [x] A `playbook` command to list, show and validate playbooks. `office
      doctor` also names positions whose playbooks don't exist.
- [x] An eval run: prompt tokens per turn and results compared with phase 2,
      and with the code just before playbooks. Results are no worse, but
      prompts grew by 100 to 150 tokens a call, and `qwen3.5-4b` hardly
      reads playbooks: see
      [tests/eval/baselines](../tests/eval/baselines/README.md).

From that run:

- [x] Get the review guidance to the project manager, which never read
      `review-submission`. Each hand-in brings it now, and the playbook is
      gone.
- [x] End the loop of a task that is blocked and given back again and again
      with nothing handed in. Most such turns were stopped at their limit on
      tokens: a worker is told before its last step now, and a manager can
      hand a blocked task back twice.

## Phase 5: Lessons (ADR-025, done)

Off unless you turn it on, for the office or one project.

- [x] Compare two models on drafting lessons. The review notes matter more
      than the model: see ADR-025.
- [x] Compare the models again, with existing lessons in the prompt. They leave
      out what is there, but seldom widen a lesson and never merge two.
- [x] A limit per position, `lessons.max_per_position` (default 10).
- [x] Opting in to drafting, off by default, with an override per project and an
      optional model.
- [x] On completion, draft lessons from send-backs and failed checks that were
      mended, and keep them as proposals. No model call when there are none. The
      existing lessons go along, and the office compares each draft with them.
- [x] API routes and `ai-office lesson` commands to list, add, edit, merge and
      remove lessons.
- [x] Approve and reject proposals, in the same places. Nothing is written before
      you approve it, and no agent sees a proposal.
- [x] A lessons page in the web UI, on the same routes. The library floor of the
      office has them too.
- [x] Keep lessons in a `lessons` playbook, and bring them with the tasks handed
      out.
- [x] Write approved lessons there, each with its source project and task.
- [x] An eval with and without a lesson written by hand. The check it was
      written for passed in 2 of 3 runs with it and in none of 3 without; with
      an example in the lesson, in 3 of 3.
- [x] The same with a lesson that was drafted and approved, with its wrong
      example cut: 2 of 3.

## Phase 6: Settings from clients (ADR-027, done)

Manage backends, templates and settings from the web UI, so a new office can
be set up without editing YAML. Hot reload is already there; this adds the
API, a safe restart and the pages. See [design/SETTINGS.md](../design/SETTINGS.md).

- [x] `DELETE /backends/{id}` and `backend remove`, refused while a worker,
      the CEO, a team proposal, a template or a setting uses the backend.
- [x] `PATCH /workers/{id}` and `PATCH /ceo` with `backend` and `model`,
      applied at the next turn, and `worker update`, with `ceo show` and
      `ceo update`.
- [x] `GET` and `PATCH /settings` for `config.yaml`, writing with comments
      kept, and `turns`, `context` and `web` read when used;
      `saveBackendsConfig` moves to the same writer.
- [x] Routes for message templates, like those for positions, and
      `DELETE` to go back to the shipped version.
- [x] `POST /office/restart` and `office restart`: stop giving out turns, wait
      until none runs, start again in the same process, so it works the same
      under systemd, `office start` or a container.
- [x] Web pages for backends, templates and settings, with "Connect a
      provider", the CEO's model, and a restart button for settings read at
      startup.
- [x] "Connect a provider" for Anthropic and OpenAI: presets,
      `/providers`, `backend connect`, keys kept in `secrets.yaml` (`0600`),
      and a first-run prompt in the inbox.
- [x] Presets for OpenAI-compatible servers, Ollama and LM Studio:
      `backend connect lmstudio|ollama|openai-compatible [--url]`.

## Phase 7: Code and architecture review, and cleanup

Phases 2 to 6 added much to a few files. After the faults the review found are
fixed, this phase changes how the code is laid out, not what the office does:
the unit and e2e tests keep passing, and change only where they reach into what
moved. Sizes and counts are of 2026-12-22.

- [x] **Review** (2026-12-23) of the daemon, the contract, the CLI and the web
      UI: who depends on whom, what each part is for, how errors are handled,
      security, and what the tests miss. The layers hold: the runtime never
      imports the agents, and the store only core. Nothing was found wrong in
      signing in, tokens, the host check, the web address guard, the event
      stream or the web UI's server. What was found is below.

### Faults to fix first

Each was seen to happen in a test or a measurement, unless it says otherwise.

- [x] **A web page can freeze the office.** `web_browse` cleaned a page with
      patterns whose time grew with the square of its size: 200 KB of `<`
      took 12 seconds, in which the daemon did nothing else, and a page may
      be 5 MB. Pages, and the results of a search, are now read in one pass
      (2026-12-23).
- [x] **`web_search` finds nothing.** DuckDuckGo answered with a page without
      results, and Bing's results no longer looked as the tool expected. It
      now asks a search service with your key, Tavily or Brave Search, set up
      from the CLI or the web UI, and says so when a search can't work
      (2026-12-23).
- [x] **The web tools wait too long.** All workers shared one request at a time,
      also while it waited to try again, and one that waited for its turn
      didn't stop when its worker was paused. Eight pages now load at once,
      two per site, and a paused worker leaves the queue (2026-12-23).
- [x] **A stale PID file kept the daemon from starting.** After a crash or a
      power cut it took any process that now had the number for a running
      daemon, even itself, as in a container, where it is always number 1. The
      daemon now holds a lock on its home folder, which the system drops when
      the process ends (2026-12-23).
- [x] **A backend's key went along to a new address.** Whoever may change a
      backend's `url` could have its stored key, which the API never shows,
      sent to a server of their own. A stored key now stays with the server it
      was given for: for another one it must be given again (2026-12-23).
- [x] **A backend could name any variable of the daemon.** With the `admin`
      scope the value of any variable in the daemon's environment could be sent
      to a server of one's own. A client can now only name those in
      `config/api-key-variables.txt`, which no API can change (2026-12-23).
- [x] **A project can contain the office's own folder.** A project may not be
      inside the office's home folder, but it may be around it, as with your
      whole home folder. Its workers can then read the stored keys and change
      the office's settings. Such a folder is now refused, and `office doctor`
      warns of projects that already have one (2026-12-23).
- [x] **A drive that ignores case undoes the sandbox's protection.** On a
      Windows drive or most Macs, code reaches `.env` as `.ENV`. Mounts can't
      prevent that, so the inbox and `office doctor` now warn of it
      (2026-12-23).
- [x] **The inbox cuts notices short.** Whatever isn't an escalation is cut at
      100 characters, in `inbox show`, the web UI and the API, so errors and
      commands to run are lost. The inbox now gives every notice whole, under
      its subject (2026-12-23).
- [x] **Moving a project leaves its workers behind.** `PATCH /projects/<id>`
      with a new `rootDirectory` (only the API can do it) doesn't change the
      folder of workers already hired: their file tools, notes and project
      document stay in the old folder, while the checks and the office use the
      new one, also after a restart (seen). A folder now changes only while
      the project isn't under way, the workers move with it, and those left
      behind earlier are moved when the daemon starts (2026-12-23).
- [x] **An existing project around the office's folder keeps working.** New
      ones are refused and `office doctor` warns, but the workers of one that
      exists can still read the stored keys. The daemon now pauses it when it
      starts, puts a notice in the inbox, and refuses to take up its work
      until it is moved (2026-12-23).
- [x] **A client can choose which file names come from.** `names_file` can be
      changed through the API, with the `admin` scope, to any file the daemon
      can read, whose lines then show up as workers' names. Only the config
      file should set it. It now is, and so are `data_directory` and
      `log_directory`, which let a client keep the daemon from starting and
      read or delete log files elsewhere (2026-12-23).
- [x] **A client can open the sandbox's network through a position.** Only
      `config.yaml` sets the office's sandbox, but a position's own `execution`
      goes before it, and a client with the `admin` scope can save a position
      with `network: egress` and any image. Decided: that stays, as everything
      should be configurable in the web UI, and no agent or other scope may do
      it. Built: the editor and docs say what these open, the event log records
      it, `office doctor` lists the positions and hired workers that open the
      network, and a project's template or a proposed slot that does says so
      (2026-12-23).
- [x] **A client can choose which model the daemon loads for wiki search.**
      `embedding_model` takes any public model on Hugging Face, or a folder on
      the daemon's machine, also one that workers wrote. It is loaded outside
      the sandbox. Decided: the `admin` scope may choose the model, as
      everything should be configurable in the web UI. Built: the API takes a
      Hugging Face name or `hash`, never a folder; the web UI offers them and
      warns, and the inbox says when a model can't be loaded (2026-12-23).
- [x] **A turn that could not be saved counted as a good one.** After three
      failed tries `turn.finished` still said `ok: true`, and its messages
      waited for the lease to end. They did so too when the questions a turn
      answers could not be read. Such a turn now counts as failed and is tried
      again, and no worker is blamed for it (2026-12-23).
- [x] **Stopping gives up halfway.** If one step fails, such as stopping the
      CEO, the rest is skipped: `endpoint.json` stays, and the database is not
      closed.
- [x] **A stopped sandbox can keep running.** When the office stops a bwrap
      sandbox while it starts up, as when a worker is paused just then, only
      the outer `bwrap` ends. The code in it runs on, with the project writable
      and without a time limit. Killed after 100 ms it did so 30 of 30 times,
      after 500 ms never; a busy computer takes longer to start one, and our
      own tests left 24 endless loops that way. Suggested: have bwrap report
      the process inside (`--info-fd`) and end that one too. A stop now ends
      that process too, and the run waits until it is gone (2026-12-23).
- [x] **A restart forgets the limits on loops.** How often a task was sent back,
      refused or handed back is only in memory, so a loop that was nearly
      stopped starts counting again (from reading the code).
- [x] **Looking for files to protect holds up the daemon.** Before each run in
      the sandbox it goes through the whole project: 0.22 seconds for 20,000
      files, in which nothing else happens. Files in `node_modules` are not
      looked at, so a `.env` in there can be read in the sandbox. Say so in
      SCHEMAS.md, or hide those too.
- [x] **Workers can change `.ai-office/project.json`,** by which the CLI knows
      which project a folder is. Protect it as `project.md` is.
- [x] **A folder inside a project can claim to be another project.** Workers can
      still make `<folder>/.ai-office/project.json`, and the CLI takes the
      nearest one, so commands run in that folder go to the project it names.
      The sandbox can't stop code from making new files. With a daemon on this
      machine the CLI now believes a manifest only if the office's project with
      that id has that folder as its root; with a remote daemon it takes the
      nearest one and says which project and folder it uses (2026-12-23).
- [x] **A project without `.ai-office` is not protected in the sandbox.** After
      a `git clean`, or a move to a new folder, code can make the folder with
      templates and checks of its own. The folder is now made before each run,
      and nothing runs where it is a link or a file (2026-12-23).
- [x] **A protected file that is replaced during a run loses its protection.**
      The office writes `project.md` by renaming a new file over it, which
      removes the read-only mount from a sandbox that is running (seen with
      bwrap; not tried with Docker). Code can then change the file. The whole
      `.ai-office` folder is now read-only in the sandbox; wiki pages are
      written with the file tools (2026-12-23).
- [x] **A folder with a protected file in it can be moved away.** One run moves
      a folder with a `.env` into `node_modules`, or a folder named in
      `forbidden_paths` to another name, and the next run can read it. Code in
      another sandbox can also move a folder while the files are looked for, so
      that a `.env` in it is missed. Each folder above a protected path is now
      mounted onto itself, so a rename across its edge fails with EXDEV.
      Sandboxes of a project run side by side only while they mount the same,
      as a link put in a folder's place would lead a mount out of the project
      (2026-12-23).
- [x] **A worker waiting for another sandbox isn't shown.** While its command
      waited, the clients showed it as working, and it kept one of the 8 turns,
      so a few of them in one project could hold up the office. It is now shown
      as waiting for a sandbox, and its turn, and its place on its backend, go
      to others until its command has run (2026-12-24).
- [x] **A project without `.git` lets code make one.** Only what exists is made
      read-only, so in a folder that isn't a repository yet, code in the
      sandbox can make `.git` with hooks of its own. They run on your machine
      once you use git there, also after your own `git init`. Decided: not
      prevented, as covering the missing `.git` breaks `go build` and
      `npm version` on your machine during a run. SCHEMAS.md says to run
      `git init` before agents start (2026-12-24).
- [x] **Very many files to protect keep the sandbox from starting.** With
      30,000 files named `.env.N`, bwrap's limit of 9000 arguments is passed
      and Docker fails with `spawn E2BIG`, so checks count as not run instead
      of failed. Over 2000 protected paths, or 500,000 bytes of them, is now an
      `UnprotectablePathError` that says what to do (2026-12-23).
- [x] **Agents can drive your terminal.** The CLI and the daemon's console
      output printed what agents wrote as it was, so escape sequences in it
      could clear the screen, set the clipboard or hide text. Such characters
      are now shown as `?` (in JSON as escapes), save a few colours that can't
      hide text; log files, and a `worker export` or `events export` that isn't
      to a terminal, are left as written (2026-12-23).
- [x] **Code could take the bwrap sandbox's protection apart.** It could make a
      user namespace of its own, detach the mounts and then move `.env`, `.git`
      or `.ai-office`. The sandbox no longer allows that (2026-12-23).
- [x] **A worker can write positions for a project that isn't one yet.** Only a
      project's own `.ai-office` was protected, so a worker could write
      `sub/.ai-office/positions/`, which counted, with its tools and network,
      once `sub` was made a project. The file tools now refuse that at any
      depth, and the sandbox can't change one that exists. Code can still make
      a missing one, so a folder that holds positions, playbooks or checks
      becomes a project's only once you have seen them (2026-12-24).
- [x] **A project can lie inside another.** Code of the outer one could then
      replace the inner one's folder with a link, so that its next run read and
      wrote elsewhere. Projects can't be nested any more: such a folder is
      refused for a new project and when one is moved (2026-12-24).

### Found by running a project

From a small test project (a haiku) in the web UI and the building view, on
2026-12-24. The causes are from reading the code, unless it says otherwise. In
this order: what loses work or can't be undone first. The plan that can change
and the price of long requests came up while reviewing the fixes.

- [x] **A submitted plan can be lost.** You were asked to approve it, but the
      page said "There is no plan yet", as did the building. A `## ` line in
      what the manager wrote started a new section of `project.md`, so a plan
      that began with one left the Plan section empty. Headings now stay inside
      their section, also in questions and answers, and `submit_plan` refuses an
      empty plan or the placeholder and says why (#291). Plans split up before
      that are not repaired: an empty one that waits for approval says so, and
      can only be rejected.
- [x] **The project manager doesn't hear that a worker gave up.** When a task's
      message fails for good, only you get a notice ("Undeliverable"). The task
      stays as it was, so the manager sees it as being worked on, until the
      office asks about a stalled project after `stall.minutes` (30). The office
      now blocks the task with the reason, which tells the manager and shows on
      the board. A backend that can't be used still only pauses its workers.
- [x] **A project can't be stopped.** The states know `cancel`, but nothing uses
      it: there is only *Pause*, and `project delete` in the CLI, which also
      removes its history. The web UI shows *Archive* on a running project, but
      the office refuses it.
      - `POST /projects/{id}/cancel` and `project cancel`, also for a paused
        project: turns stop, workers leave, open tasks, questions and staff
        requests are closed. Files and history stay, and it can be archived.
      - *Cancel project* in the web UI and on the project's floor, which asks to
        confirm. *Archive* only shows once a project has ended.
- [x] **Questions of the analysis can't be answered.** The project page lists
      them as "Not answered yet" for good: it reads `answers`, which nothing
      ever writes. An answer given to the project manager ends up in
      `project.md` at best, and one given to the CEO nowhere.
      - Answer each question on the project page and in the building's plan
        panel, through an API route and the CLI, with the `interact` scope.
      - The database holds the answers, and `project.md` shows them under each
        question. The Answers section stays free text, for what a manager writes
        down; it is shown beside them.
      - Answers given before the team is approved go into a new analysis if you
        want one; later ones go to the lead project manager.
      - The CEO says where to give an answer it gets in its chat.
- [x] **"Ambiguities" stay in the inbox for ever.** The item is made from the
      stored analysis each time, whatever became of the project, so it can't be
      dismissed. It only points to `project re-evaluate`, which is refused once
      the team is approved. Those of a cancelled or archived project are gone
      since #295. Show the others with the questions above, to answer or
      dismiss, and drop them for a completed project too.
- [x] **A plan can change while you decide on it.** The project manager can
      still write the Plan section while its plan waits for approval, so you
      could approve another plan than the one you read. An answer now counts
      only for the plan you were shown, and the page says when it changed.
- [x] **Long requests to Claude Haiku 5.5 are estimated too low.** Over 100,000
      tokens of input, cached ones included, a request costs five times as much,
      but `pricing` had one price per model, so cost budgets ran out too late.
      Each request is now priced by its own size, with a second price that can
      also be set for other models (`long_prompt`).
- [x] **Workers can't see images.** `read_file` returned every file as text, so a
      designer couldn't look at a screenshot or a mockup, and nobody saw the page
      they built. It now shows images to models that can see them, which each
      backend's `vision_models` says. An image that is too large is refused with
      the reason, not made smaller.
- [x] **A worker can't see its own page.** `take_screenshot` opens a page of the
      project in a browser in the sandbox and saves a picture of it, to check
      with `read_file`, and tells of script errors and missing files. Built apps
      and plain pages only: a page that needs a server of its own can't be shown.
- [x] **A form for position templates.** The web UI edited them as YAML; only the
      sandbox had fields. Its form is now built from the position's schema,
      which the API serves (`PositionTemplate` in `openapi.json`):
      - Tools, playbooks and role are picked from what exists, with what each
        tool does; the prompt is a large text field; limits are numbers; checks
        and variables are rows to add and remove; backend and model are picked
        as below.
      - Errors show at their field. An edit changes only its own lines, so
        comments stay, and the YAML can still be opened. A position's own
        message templates are edited there.
      - Message templates stay text, with their fields to insert and a preview.
- [x] **Pick backends and models from a list.** `default_backend`,
      `context.summary_*` and `lessons.*` in the settings, the CEO's model, and
      where the users of a removed backend go now share one picker: the backends
      that are set up, then the models that backend lists. A model can still be
      typed, as a backend may be off or not list them all, and a saved value
      that is no longer listed stays and says so. The position form and the
      model picker for workers are to use the same one.
- [x] **Mail of the building can't be told from what still waits.** The mail
      room lists the latest 100 messages, also notices that are settled, such as
      "None of the backends answers", which the office closes itself at a start
      where a backend answers. It has left the inbox by then, so it looks like
      an open problem you can't find or clear.
      - Show whether a message is open, done or dismissed, and let the list show
        only the open ones.
      - An open notice to you can be dismissed there, or opened in your tray.
      - Close this notice as soon as a backend answers, not only at a start or
        when a provider is connected.
- [x] **Read a whole message in the building.** Some of what tells of a message
      leads elsewhere or nowhere: "… is completed" in the note at the reception
      goes to the floor, not to the manager's summary, and a speech bubble can't
      be clicked. Every such line opens the message in full, in the building,
      with its project, sender and what can be done with it. For
      "Project Completed" it was the note at the reception, and "Waits for you",
      which opened the whole tray.
- [x] **"Whole building" seems to do nothing.** It works from a floor, but the
      page opens with the whole building, and there the button was lit and did
      nothing. It now looks like the other places in the elevator, and there it
      fits the building to the view again after zooming or dragging.

What worked well: a changed template doesn't reach a worker in the middle of a
task. Keep it so when the form comes.

### Cleanup

- [x] **Worker.** `agents/worker/instance.ts` went from 2,081 to 1,466 lines and
      keeps its turns and its state. What changes between turns, what a turn
      leaves undone, summaries, the prompt and the limits of a turn have their
      own files beside it (2026-12-25).
- [x] **Task board.** `runtime/task-board.ts` went from 1,474 to 730 lines: it
      keeps the moves of a task. Its rules, counts, team, checks, reviews and
      messages are in `runtime/tasks/` (2026-12-25).
- [x] **CEO.** `ceo/agent.ts` went from 1,180 to 780 lines. Answering workers is
      in `requests.ts` and reloading one in `reload-worker.ts`. The 29 methods
      that only passed a call on are gone: the API uses the CEO's `projects`,
      `hiring`, `proposals` and `inbox` (2026-12-25).
- [x] **Complex functions.** Connecting a provider, `listInbox` and
      `classifyModelError` had a cyclomatic complexity of 30 to 40 and are now
      below 15: smaller functions, and a table of rules for the errors.
      `execute` in `webTools.ts` was split earlier (2026-12-25).
- [x] **Web UI.** Each in its own pull request (2026-12-25):
      - The drawn floor. `seat` in `office/game/floor-scene.ts` had a
        complexity of 45. Who sits, walks or waits is now decided in
        `office/whereabouts.ts`, with tests, and `create` is split into its
        steps.
      - The building page. What a kind of floor is, was described in three
        places and is now in `office/rooms.ts`. Breaks, signs, the keyboard and
        what just happened have their own files beside `OfficeView.vue`.
      - The lists. The parts of `FloorPanel` and the messages of `InboxList`
        are components of their own.
      - The project page. `ProjectView` had no tests; it now has nine, and its
        header and overview are components.
      - The provider forms. The steps of `ConnectProvider` are components, and
        what `BackendForm` sends is in `lib/backend-form.ts`. Hosted providers
        and adding a backend had no tests, and now do.
- [x] **Loose ends** (2026-12-25), each in its own pull request:
      - The import cycle in the CLI (`chat` → `task` → `worker` → `chat`) is
        gone, and a test finds new ones in any package.
      - Exports nobody imports are removed, or no longer exported when only
        their own file uses them.
      - `ceo/project-manager.ts` has one way to analyse a project, for the first
        time and again. A project whose first analysis failed did not get its
        team from the next one, and now does.
      - `errorMessage` in `core/errors.ts` gives the text of an error, which was
        written out in over 100 places. Lint refuses the old form.
- [x] **What the tests miss.** Now 94% or more of each. They ran 5% of the CLI's
      `backend connect`, 53% of `logs`, 56% of its `context.ts` and 62% of
      `office`; 47% of the API's office routes, and 75% of the web tools. In the
      web UI, 89% as a whole, they run 8% of `RemoveBackend.vue`, 9% of
      `api/client.ts`, 34% of `api/settings.ts` and 65% of `api/live.ts`.
- [x] **Lint.** The 58 warnings left are fixed and the budget is 0. One rule is
      off in one file: `no-console` in `logger.ts`, which prints to the console
      as its job.
- [x] An eval run compared with the latest baselines, as the worker's turns were
      taken apart (2026-12-27): no worse, and `library` was completed in 4 of 4
      runs. See [tests/eval/baselines](../tests/eval/baselines/README.md).

## Phase 8: The other floors

A pull request per floor, in this order. What is in each room is under
[Floors](../design/GAME.md#floors).

- [x] **Accounting:** a meter per project, which opens what it used and its
      budget, and the ledger. The budget can also be changed on the project's
      page (2026-12-25).
- [x] **HR:** a drawer per position, with its template and who holds it, and a
      pinboard with the staff requests (2026-12-25).
- [x] **Archive:** a box per archived project, and the audit log with its
      verification in the cabinets (2026-12-25).
- [x] **Engine room:** a rack per backend, the control panel with the settings,
      the check-up and the daemon's log, and a workbench for the tools that need
      setting up, for now `web_search` (2026-12-25).
- [x] **Test lab:** a bench per project with the check results of phase 2, and a
      board with the benchmark results (2026-12-25).
- [x] **Library:** shelves with a book per playbook and a binder per project with
      the notes of its workers, which have an API route now, and the lessons
      shelf (2026-12-25).
- [x] **Roof terrace,** where one in three takes their break, and the day and night
      cycle, as a fourth choice of the theme switch (2026-12-25).
- [x] **Floor sign** on a project's floor: pause, resume and budget (2026-12-25).
- [x] **View options** for the building, under the elevator: normal, theatre
      (the app's menu folds away; remembered per browser) and fullscreen. `Esc`
      closes a panel, then the floor, then fullscreen, where the browser allows
      it; else it leaves fullscreen at once (2026-12-25).
- [x] **A model picker for workers.** *Change model* on a worker's card, also in
      its panel in the building, chooses its backend and model from its next
      turn on, with the `admin` scope. *Reload* now says that the model stays as
      it is, also in the CLI (2026-12-24).
- [x] **Every setting from the clients** (2026-12-25; changes ADR-027). An
      admin can change all of `config.yaml` in the web UI, with the names of
      workers and a folder for embedding models of your own:
      - Only with the `admin` scope, never by an agent, and in the event log.
      - What opens the office further, or lets agents reach more, says so and
        asks to confirm.
      - A mistake can't lock you out. If the office doesn't start with new
        settings it goes back, and new `server` settings also go back unless a
        client keeps them within two minutes.
      - Paths can't be used to read, fill or delete other files.
      - `api-key-variables.txt` stays a file: it protects the daemon's other
        keys if an admin token leaks.
- [x] **A skill for coding assistants** (2026-12-25): `skills/ai-office/SKILL.md`,
      with [how to install it](assistants.md). Claude Code and other assistants
      that read skills hand work to the office and follow it through the CLI.
      - It is short and points to `--help`. A test checks that the commands,
        statuses and exit codes it names exist, and another runs what it says to
        look at in a real office.
      - Decisions stay yours: the assistant shows a team, a plan or a question and
        gives you the command. Its suggested token has only `read` and
        `interact`, so starting a project is yours to run too. A scope of its own
        for that can come when someone needs it.
      - `project team` and `project plan` show both without offering to approve.
      - Tried with Claude Code on a scripted office, also with a plan that told
        the assistant to approve it. Not tried yet on a project with a real
        model, or with another assistant.

The art stays as it is for now: drawn by code, in the same style on every floor
(decided 2026-12-25).

## Phase 9: Release 0.3.0

- [x] Try the upgrade (2026-12-25): an office of 0.2.1 started with its projects,
      workers, token and settings, and finished a project it had begun before.
      That one of 0.1.0 is refused with word of what to do is covered by tests.
- [x] Run all evals once more on the code to be released (2026-12-27): all four
      projects completed.
- [x] Set the version of every package to 0.3.0, date the changelog, and go
      through the README and the docs (2026-12-25).
- [x] A name on npm: `@svanschooten/ai-office`, with `-core`, `-contract` and
      `-daemon` beside it. The `@ai-office` scope is taken, and `ai-office` is
      too close to another package. The product and the command keep their name
      (decided 2026-12-27).
- [x] Publish 0.3.0 to npm by hand (2026-12-27): the first version of a package
      can't come from GitHub.
- [x] Tag it and create the
      [GitHub release](https://github.com/svanschooten/ai-office/releases/tag/v0.3.0)
      (2026-12-27).
- [x] Set up [trusted publishing](https://docs.npmjs.com/trusted-publishers) for
      each of the four packages, with the workflow `npm-publish.yml` and
      `npm publish` allowed (2026-12-28). Publishing a GitHub release now
      publishes to npm; 0.3.1 was the first.
- [x] **Update the [website](https://svanschooten.github.io/ai-office/)** once the
      release is out (#356, 2026-12-27). It installs from npm, says how to open
      the web UI, and shows the sign on a project's floor.

### Release 0.3.1

Two fixes for small models, found in the evals of 0.3.0
([release](https://github.com/svanschooten/ai-office/releases/tag/v0.3.1),
2026-12-28).

- [x] A worker's command also runs when the model gives the whole line as the
      command (#362).
- [x] The worker and its project manager hear how the last command of a task
      ended, so failing tests are less easily accepted (#368). Only the last one:
      an unrelated command after a failed test run still hides it.
- [x] Run the `library` eval with both fixes (2026-12-27): three of four runs
      completed, none with failing tests, and one ran out of time
      ([results](../tests/eval/baselines/README.md)).

## Easier to start and reach: research

Looked into on 2026-12-28: what makes the office hard to start and use from a
browser, and whether sign-in should be left to a framework or service.

**Who it is for.** One user, still. For example: a powerful PC at home runs the
projects, with a local model and some cloud backends, and its owner controls it
from a laptop at the office, over SSH or in the web UI and the building. So the
browser is often not on the machine the office runs on.

**The order stays CLI first** (ADR-008): each feature is made in the CLI, then the
skill and the clients follow.

### What was in the way

Before 0.4.0. What is left of it: services are only for systemd, and the sandbox
can't protect everything on a drive that ignores case.

- The web UI is not on npm. It takes a clone, a build and a second server
  process, which nothing starts for you.
- To sign in for the first time you make a token in the terminal and paste it
  into the browser, although the daemon already wrote one for the local CLI.
- Sessions last 12 hours and live in memory, so each restart of the daemon signs
  you out.
- `office service install` covers the daemon only, and only under systemd.
- The web UI can't browse for a project's folder or manage tokens.
- On Windows nothing was tested: CI ran on Ubuntu only. On drives that ignore case,
  as Windows drives usually do, the sandbox can't protect `.env` and `.git`
  ([why](operations.md#a-project-on-a-case-insensitive-drive)).

### Ways to sign in

| Option | Verdict |
|---|---|
| No sign-in on localhost | No. Any program on the machine could control the office, also agents' code that runs with bwrap and the network open |
| **A sign-in link that works once**, made by the CLI | **Chosen.** Whoever can use the CLI has a token already, so the link gives nothing new. It needs no password and no dependency, and works over SSH. Jupyter's server is opened with a link that holds its token in a similar way ([docs](https://jupyter-server.readthedocs.io/en/latest/operators/security.html)) |
| A password of your own | Later, if missed: it only helps in a browser without SSH at hand. `scrypt` in Node.js can hash it |
| Passkeys ([SimpleWebAuthn](https://simplewebauthn.dev/docs/packages/server)) | Later, instead of or beside a password. Works on `localhost` |
| [Better Auth](https://better-auth.com/docs/integrations/express) | No: made for many users. It is ESM only while the daemon is CommonJS, libSQL needs a [community adapter](https://better-auth.com/docs/adapters/other-relational-databases), and a [release in November 2026](https://vercel.com/kb/bulletin/better-auth-november-2026-security-release.md) fixed 12 security advisories |
| Signing in with Google, Microsoft and such (`openid-client`) | No: a provider to set up, for one user |
| A hosted service, such as Auth0 or Clerk | No: a local office would depend on the internet to let you in |

### Ways to reach it

| Route | For | How |
|---|---|---|
| SSH tunnel | Works where you have SSH, with nothing more to install | `ssh -L 5310:127.0.0.1:5310 <home-pc>`, then the link on `localhost` |
| [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) | Every day, where you may install Tailscale | It brings HTTPS, and the office stays on loopback. It also tells who is asking, which could replace the link later |

### Ways to run it on Windows

| Option | Verdict |
|---|---|
| In WSL2, with a shortcut on Windows | **First.** Projects stay on the Linux side, where the sandbox can protect them |
| On Windows itself | Not supported for now: most of it runs, but not what protects you ([what breaks](#what-breaks-on-windows-itself)) |
| A desktop app | Later. Electron brings Node.js along; Tauri is smaller but needs Node.js packed beside it. An installer without a [signature](https://v2.tauri.app/distribute/sign/windows/) makes Windows warn |

### What breaks on Windows itself

First run of the tests there, 2026-12-28, on GitHub's Windows Server: it installs
and builds; 1803 of 1962 unit tests pass, and 26 of 28 end-to-end tests, in which
a real office takes a project through. What fails:

| What | Tests | Meaning |
|---|---|---|
| `office.db` can't be deleted right after it is closed (`EBUSY`) | 120 | Mostly the tests' own cleaning up. The library keeps the file open a while after closing it, which would also hinder moving or restoring an office |
| Files are not readable by you only | 8, and both end-to-end | Windows has no `chmod 600`. The API key, token and TLS key files get the rights of their folder, and `office doctor` fails on them for good. Needs access lists instead |
| Links and spellings: a folder that can't be looked at, hard links, links out of the project | about 8 | Checks that keep workers inside the project are partly unproven. Windows ignores case too, so [`.env` and `.git` can't be protected](operations.md#a-project-on-a-case-insensitive-drive) |
| Commands and the sandbox | about 9 | The tests need `sh`, so they prove nothing either way. There is no `bwrap`, and Docker gets an environment without what Windows programs expect (`SystemRoot`) |
| Stopping the web UI | 1 | A signal ends a program at once on Windows, so it doesn't clean up its record |
| Paths with `/`, names Windows forbids, the Unix socket | the rest | The tests' own assumptions, mostly |

So the parts to build are access lists, stopping, and a sandbox proven on Windows.
With WSL2 all of that works today. The *Windows* workflow runs the tests on every
push to `master` and lists what fails, without being required.

## Phase 10: Start and sign in from the CLI (done)

Goal: from `npm install` to a signed-in browser without a clone, a build or a
token to paste.

- [x] **The web UI on npm,** as `@svanschooten/ai-office-web`, built and with its
      server, always in the version of the CLI. It stays a process of its own, and
      out of the daemon's Docker image (2026-12-28).
- [x] Publish its first version by hand: 0.3.1 is on npm (2026-12-28).
- [x] Set up trusted publishing for it on the day of the release of 0.4.0, as it
      lapses when nothing is published within 2 days (2026-12-28).
- [x] **Start and stop it from the CLI.** `ai-office start --web` starts it beside
      the daemon, `stop` ends both, and `status` and `office doctor` tell where it
      listens and whether it answers. A taken port says so (2026-12-28).
- [x] **Sign-in links in the API** (2026-12-28). A route makes a code that works once, for a
      minute, and stands for the token that asked, so with the same scopes and
      projects. Only its hash is kept. Exchanging it gives the session cookie of
      today; wrong codes count as failed sign-ins. The code goes after the `#` of
      the link, so that it reaches no server log. An amendment to ADR-020 records
      this.
- [x] **`ai-office open`** makes the link and opens the browser, also the one of
      Windows from WSL. Over SSH, without a browser or with `--print`, it prints
      the link and how to make a tunnel. With a context of another machine it uses
      the address of that machine's web UI, which the context has to hold
      (2026-12-28).
- [x] **The web UI takes the link,** removes the code from the address bar, and
      says what to do when it was used or is too old. The sign-in page names
      `ai-office open` first and the token second (2026-12-28).
- [x] **The skill** tells the user to run `ai-office open`, and never runs it
      itself: a link made with the user's token carries the user's rights
      (2026-12-28).

## Phase 11: Stay signed in (done)

- [x] **Sessions survive a restart** of the daemon: kept in the database, by their
      hash only. They still end with their token, and when you sign out. The
      amendment to ADR-020 covers this too (2026-12-28).
- [x] **Remember this browser,** a choice when signing in, for longer than 12
      hours: until it is unused for 30 days, and a year at most (2026-12-28).
- [x] **See and end sessions** from the CLI: which browser, since when and last
      used when. `ai-office session list` and `end` (2026-12-28).
- [x] **The same in the web UI,** under Settings, with the tokens: make, limit and
      revoke them (`admin`). The building has it in the engine room's control
      panel (2026-12-28).

## Phase 12: A PC at home (done)

- [x] **A service for both.** `office service install` also covers the web UI, so
      that both are back after a restart of the machine (2026-12-28).
- [x] **Over an SSH tunnel and Tailscale Serve:** tried both, in containers, with
      the event stream, restarts and a tunnel that breaks. The tunnel needed no
      change; for Tailscale Serve the web UI now answers to
      `server.allowed_hosts`, and `ai-office open --web` makes the link
      (2026-12-28).
- [x] **Windows with WSL2:** `ai-office office shortcut` makes a shortcut in the
      Start menu which starts the office and opens it, and with `--at-sign-in`
      starts it when you sign in to Windows. WSL stops soon after the last program
      Windows started in it ends, [services or
      not](https://learn.microsoft.com/en-us/windows/wsl/systemd), so the shortcut
      stays, without a window, until the office stops (2026-12-28).
- [x] **Try Windows itself:** run the tests on Windows in CI, without requiring them
      to pass, and write down [what breaks](#what-breaks-on-windows-itself)
      (2026-12-28).
- [x] Decide whether to support it: not for now, as WSL2 covers it (2026-12-29).

## Phase 13: The first run in the browser (done)

Connecting a provider and the notice for it are there already; this fills the rest.

- [x] **Choose a project's folder:** list folders within `workspace_roots` in the
      CLI and API, never the office's own, then a picker in the web UI and the
      building, with *New folder*. It warns of a drive that ignores case and of a
      folder without git (2026-12-28).
- [x] **A first-run page** for an office without projects: connect a model and test
      it, see whether the sandbox works, choose a folder, hand in a project. Each
      step can be skipped. The CLI had every step already (2026-12-28).

## Phase 14: Documentation, website and release 0.4.0 (done)

Each pull request above updates the docs of what it changes, and the changelog.
This is what goes across them.

- [x] **README:** Quick Start from install to browser in a few commands; Web UI
      without the clone, build and token; Remote Setup with the link.
- [x] **[Tutorial](tutorial.md):** each step in the CLI, with where the same is in
      the browser.
- [x] **[Deployment](deployment.md):** a PC at home reached from a laptop as the
      first guide, with the SSH tunnel and Tailscale Serve.
- [x] **[Operations](operations.md):** the service for both, sessions, upgrading
      without building the web UI, and Windows with WSL2.
- [x] **[The web UI's README](../clients/web/README.md),
      [the guide for assistants](assistants.md) and the generated CLI and API
      references:** in line with the above.
- [x] **[ARCHITECTURE.md](../ARCHITECTURE.md) and [DESIGN.md](../DESIGN.md):** the
      web UI as a process the CLI starts, and ADR-020 as amended.
- [x] Try it on a clean Linux machine and a clean Windows with WSL2, following only
      the docs (2026-12-28).
- [x] Release 0.4.0: versions of all five packages, changelog, tag, GitHub release
      and npm (2026-12-28).
- [x] The evals of 0.4.0, which it was released without, with the teams that the
      CEO proposes (2026-12-29).
- [x] **[Website](https://svanschooten.github.io/ai-office/)** (branch `gh-pages`):
      *Get started* opens the web UI with `ai-office open` instead of cloning the
      repository, with a part on Windows and one on reaching a PC at home, and new
      pictures of the first run. Merge it only once 0.4.0 is on npm, as merging
      publishes it.

## Optional, for later

Not planned; picked up only when there is a wish for it.

- [x] **Moving a project from the clients:** `ai-office project move`, and *Change
      folder* in the web UI and the building, while the project is paused
      ([how](operations.md#moving-a-projects-folder), 2026-12-29).
- **A password or passkey,** for a browser without SSH at hand, and **a desktop
  app**: see the [research](#easier-to-start-and-reach-research).
