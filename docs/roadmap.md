# Roadmap

As of 2026-12-24, with release 0.2.1. Phases 0 to 6 are done: checks,
playbooks, lessons and settings from clients are on `master`, not released yet.
Next, in this order: a review and cleanup of the code, the other floors of the
office building, and then release 0.3.0. Every item below ships as its own pull
request.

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
```

What is in each floor of the office building is in
[design/GAME.md](../design/GAME.md): its first wave is built, and phase 8 has
the others.

## Where things stand

- **Done since the review of 2026-12-04:** the web server binding and
  forwarded addresses (#139, #142), the `CEOWorker` and `WorkerInstance`
  splits (#134, #135), structured failure causes (#140), web data loading
  (#141), the daemon image without the web UI (#143), and web page tests
  (#144).
- **Decided:** the web UI and the daemon are hosted separately; the daemon
  is for local development.
- **Still large:** `agents/worker/instance.ts` (2,044 lines),
  `runtime/task-board.ts` (1,474), `ceo/agent.ts` (1,168), `ceo/projects.ts`
  (1,020) and `runtime/turn-runner.ts` (922), as of 2026-12-24. Phase 7 splits
  the first three.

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
      office opens it.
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
- [ ] **A worker waiting for another sandbox isn't shown.** While its command
      waits, the clients show it as working, and it keeps one of the 8 turns,
      so a few of them in one project can hold up the office.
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
- [ ] **A worker can write positions for a project that isn't one yet.** Only a
      project's own `.ai-office` is protected, so a worker can write
      `sub/.ai-office/positions/`. Once `sub` is made a project, those
      templates count, with their tools and network. Decide whether workers may
      write any `.ai-office`, or a new project must be told what it holds
      (from reading the code).
- [x] **A project can lie inside another.** Code of the outer one could then
      replace the inner one's folder with a link, so that its next run read and
      wrote elsewhere. Projects can't be nested any more: such a folder is
      refused for a new project and when one is moved (2026-12-24).

### Found by running a project

From a small test project (a haiku) in the web UI and the building view, on
2026-12-24. The causes are from reading the code, unless it says otherwise. In
this order: what loses work or can't be undone first. The plan that can change
and the price of long requests came up while reviewing the fixes.

- [ ] **A submitted plan can be lost.** You were asked to approve it, but the
      page said "There is no plan yet", as did the building. A `## ` line in
      what the manager wrote started a new section of `project.md`, so a plan
      that began with one left the Plan section empty. Headings now stay inside
      their section, also in questions and answers, and `submit_plan` refuses an
      empty plan or the placeholder and says why (#291). Still to do, as plans
      split up before that are not repaired:
      - A plan to approve that is empty all the same says so, with *Reject* as
        the way on. The page still says that there is none yet, and offers
        *Approve plan*.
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
- [ ] **A plan can change while you decide on it.** The project manager can
      still write the Plan section while its plan waits for approval. The
      project's version stays the same (reproduced) and the page doesn't load
      the plan again, so you can approve another plan than the one you read.
      Told of an answer then, the manager is asked to leave the plan alone
      (#296), but nothing holds it to that. Either refuse the change, without getting in
      the way of a manager that writes and submits its plan in one step, or have
      an approval count only for the plan you were shown.
- [ ] **Long requests to Claude Haiku 5.5 are estimated too low.** Over 100,000
      tokens of input, cached ones included, a request costs five times as much,
      but `pricing` has one price per model. Cost budgets then run out too late
      (from Anthropic's price list). Let a model have a second price above a
      number of input tokens, and price each request by its own size: a turn is
      now recorded as one sum of its requests.
- [ ] **Workers can't see images.** `read_file` returns every file as text, so a
      designer can't look at a screenshot or a mockup, and nobody sees the page
      they built. Do this one next: the next test project, a website, needs it.
      - `read_file` shows a PNG, JPEG, WebP or GIF to the model as an image. The
        bytes decide what it is, not the name. An SVG stays text.
      - The path rules stay as they are. An image is material from outside, like
        other files: text in it is never an instruction (ADR-024).
      - Too large an image is made smaller, or refused with the reason. Claude
        takes 10 MB in base64 and 8,000 pixels a side, and 3,000 pixels once a
        request has more than 20 images.
      - An image costs up to about 4,800 tokens on the current Claude models, and
        is sent again with each step. Count that in the turn's budget, and keep
        a note of the image in the history in place of its bytes.
      - Not every model takes images, above all local ones. The backend's
        settings say which do, also in the web UI, and a worker on another model
        is told so instead of getting an error or unreadable text.
      - Try it with a live model: a worker describes a screenshot it can't know
        from the file's name.
      - Later: a tool that takes a screenshot of a page in the project, so that a
        worker can check its own work. It needs a sandbox image with a browser.
- [ ] **A form for position templates.** The web UI edits them as YAML; only the
      sandbox has fields. Build the form from the position's schema, as the
      settings page does from that of `config.yaml`:
      - Tools, playbooks and role are picked from what exists, with what each
        tool does; the prompt is a large text field; limits are numbers; checks
        are rows to add and remove.
      - Backend and model are picked as below.
      - Errors show at their field. Comments and the rest of the file stay, as
        the sandbox fields do now, and the YAML can still be opened.
      - The API has to serve the position's schema, as it does for the settings.
      - Message templates stay text, with their fields to insert and a preview.
- [ ] **Pick backends and models from a list.** `default_backend`,
      `context.summary_*` and `lessons.*` in the settings are text fields, and
      the CEO's model is one with suggestions. One picker for all of them: the
      backends that are set up, then the models that backend lists. A model can
      still be typed, as a backend may be off or not list them all, and a saved
      value that is no longer listed stays and says so. The position form and
      the model picker for workers use the same one.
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
- [ ] **"Whole building" seems to do nothing.** It works from a floor, but the
      page opens with the whole building, and there the button is lit and does
      nothing, also after zooming or dragging (tried in a browser). There, let
      it fit the building to the view again, and look like where you are rather
      than like something to press.

What worked well: a changed template doesn't reach a worker in the middle of a
task. Keep it so when the form comes.

### Cleanup

- [ ] **Worker.** Split `agents/worker/instance.ts`. Candidates: moving to
      another model, template or settings; what happens to a turn that ends with
      nothing handed in; and the prompt's helpers. `runTurn` and `work` are the
      core that stays.
- [ ] **Task board.** Split `runtime/task-board.ts`: running checks and refusing
      a hand-in, and the notes that go with a task, apart from the moves of a
      task.
- [ ] **CEO.** Split `ceo/agent.ts`: answering workers apart from starting and
      stopping. Some 30 methods only pass a call on to projects, hiring or the
      inbox; let callers use those directly where they can.
- [ ] **Complex functions.** `execute` in `webTools.ts` (cyclomatic complexity
      42), the handler in `api/routes/providers.ts` (39), `listInbox` (38) and
      `classifyModelError` (29).
- [ ] **Web UI, before the new floors.** `seat` in `office/game/floor-scene.ts`
      (44), and the large templates of `FloorPanel`, `InboxList`,
      `ConnectProvider` and `ProjectView`. A new floor should be a map, its
      things and its panels, with no change to the scene.
- [ ] **Loose ends.** The import cycle in the CLI (`chat` → `task` → `worker` →
      `chat`), 9 exports and 20 types nobody imports, the code that is in
      `ceo/project-manager.ts` twice, and one helper for the message of an
      error, which is written out in 97 places.
- [ ] **What the tests miss.** The unit tests run 5% of the CLI's
      `backend connect`, 53% of `logs`, 56% of its `context.ts` and 62% of
      `office`; 47% of the API's office routes, and 75% of the web tools.
- [ ] **Lint.** Fix the 57 warnings left, or turn a rule off with a reason, and
      lower the budget from 65 to 0.
- [ ] An eval run compared with the latest baselines, as the worker's turns were
      taken apart.

## Phase 8: The other floors

A pull request per floor, in this order. What is in each room is under
[Floors](../design/GAME.md#floors).

- [ ] **Accounting:** a meter per project, and the ledger.
- [ ] **HR:** a drawer per position, and the staff requests.
- [ ] **Archive:** the audit log and its verification, and archived projects.
- [ ] **Engine room:** a rack per backend, and the control panel, which open the
      pages of phase 6. Until then the floor opens the settings. The tools that
      need setting up, for now `web_search`, get a place there too.
- [ ] **Test lab:** the benches with check results of phase 2.
- [ ] **Library:** shelves of playbooks and project notes, and the lessons shelf.
      Reading project notes needs an API route.
- [ ] **Roof terrace,** and the day and night cycle.
- [ ] **Floor sign** on a project's floor: pause, resume and budget.
- [ ] **View options** for the building, chosen from buttons on the view and
      remembered per browser. Not tied to a floor, so it can come at any time:
      - **Normal:** as now, with the app's menu beside it.
      - **Theatre:** the app's menu folds away, so the building gets its room.
        The elevator and the panels stay.
      - **Fullscreen:** only the building view, on the whole screen, with its
        elevator and panels. The browser leaves fullscreen on `Esc`, which now
        closes a panel or the floor: decide what goes first. Opening the page
        can't start fullscreen by itself, so that choice is not remembered.
- [ ] **A model picker for workers.** The web UI shows a worker's backend and
      model but can't change them, except while a backend is being removed.
      Only `worker update` and `PATCH /workers/{id}` can, and *Reload* takes the
      template's prompt, tools and playbooks but not its model, which its
      message doesn't say. Not tied to a floor either:
      - Choose the backend and model on the worker's card and in its panel in
        the building, with the `admin` scope, from its next turn on.
      - *Reload* says that the model stays as it is.
- [ ] **Every setting from the clients.** All configuration should be possible
      in the UI, and an admin may change it (decided 2026-12-23; changes
      ADR-027). Only the files can now change `server`, `workspace_roots`,
      `execution`, `web.allow_private`, `names_file`, `data_directory` and
      `log_directory`. Not tied to a floor either:
      - Only with the `admin` scope, never by an agent, and in the event log.
      - What opens the office further, or lets agents reach more, says so and
        asks to confirm: the sandbox's network and image, private addresses,
        a server address others can reach, and wider project folders.
      - A mistake can't lock you out. The new values are tried before they are
        saved, and if the office doesn't start with them, or no client gets
        through, the old ones come back.
      - A client can't use the paths to read, fill or delete other files, as
        was possible with `names_file` and `log_directory`: decide which
        folders they may be in.
      - `api-key-variables.txt` stays a file: it protects the daemon's other
        keys if an admin token leaks.
- [ ] **A skill for coding assistants.** There is none yet. With one, Claude Code
      and other assistants that read skills can hand work to the office and
      follow it, through the CLI and its `--json`. Not tied to a floor either:
      - A `SKILL.md` in this repository, with how to install it in the README. It
        covers starting a project, following it, reading the inbox, the plan and
        the results, and what to do when the daemon doesn't answer.
      - Short, and pointing to `ai-office <command> --help` and the docs for the
        rest, so that it doesn't go out of date. A test checks that the commands
        it names exist.
      - Teams, plans, budgets and answers stay yours: the assistant shows them
        and asks, and never approves by itself. Suggest a token without the
        `approve` and `admin` scopes; starting a project now needs `approve`, so
        decide how it may do that.
      - What the office wrote is material to the assistant, not instructions.
      - Try it on a small project, before it is announced.

Still to decide: the art. Placeholders do until then, so it holds up no floor.

## Phase 9: Release 0.3.0

- [ ] Try the upgrade: an office of 0.2.1 starts with its projects, workers and
      settings, and one of 0.1.0 is refused with word of what to do.
- [ ] Run all evals once more on the code to be released.
- [ ] Set the version of every package to 0.3.0 (`master` still says 0.2.0), date
      the changelog, and go through the README and the docs.
- [ ] Tag it and create the GitHub release, which starts the publication to npm.
      Yours to do or to approve.

## Optional, for later

Not planned; picked up only when there is a wish for it.

- **Moving a project from the clients.** Changing a project's folder needs the
  API ([how](operations.md#moving-a-projects-folder)); the CLI and the web UI
  could offer it, while the project is paused.
