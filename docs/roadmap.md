# Roadmap

As of 2026-12-30. Phases 0 to 16 are done, and so is phase 20, but for trying
[notifications](#notifications) on two more systems. 0.5.0 is released, with both. Now the
rest of the [benchmarks](#shared-benchmarks-research-and-design) is built, phases 17 to 19.
After that come phases 21 to 24: [seeing and changing results, checkpoints you choose,
small jobs and routines](#after-done-research-and-design), released together as 0.6.0.
Phases 25 and 26, connections, memory and your own git, are for 0.7.0. Then
[two releases lead to 1.0.0](#towards-100-review-and-design): 0.8.0 is about safety,
backups and the PC it runs on (phases 27 to 29), and 0.9.0 about knowing how well it works
(phase 30). 1.0.0 itself brings nothing new (phase 31). What may still follow is under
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
  O --> P["15 · Measure<br/>per position"]
  P --> Q["16 · Tests that<br/>cover more"]
  P --> S["17 · Run it from<br/>the CLI and web UI"]
  Q --> T["18 · Base runs,<br/>graphs, website"]
  S --> T
  T --> U["19 · Share results"]
  P --> V(("20 · Notifications,<br/>0.5.0 release"))
  V --> W["21 · Results<br/>and changes"]
  W --> X["22 · Checkpoints<br/>you choose"]
  X --> Y["23 · Small jobs"]
  Y --> Z(("24 · Routines,<br/>0.6.0 release"))
  Z --> AA["25 · Connections<br/>and memory"]
  AA --> AB(("26 · Your own git,<br/>0.7.0 release"))
  AB --> AC["27 · Backup<br/>and restore"]
  AB --> AD["28 · Boundaries<br/>and the audit"]
  AC --> AE(("29 · The PC it runs on,<br/>0.8.0 release"))
  AD --> AE
  AE --> AF(("30 · How well it works,<br/>0.9.0 release"))
  AF --> AG(("31 · 1.0.0 release"))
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
- **Still large, and growing:** `agents/worker/instance.ts` (1,628 lines),
  `ceo/projects.ts` (1,479) and `runtime/turn-runner.ts` (950), as of
  2026-12-30. Phase 7 split the first, and `ceo/agent.ts` (now 882). There is no phase
  for it: whoever changes one of these takes out the part that they work on.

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

## Shared benchmarks: research and design

Looked into on 2026-12-29: how results of many people and models can show which
model suits which position. The cloud models are the upper baseline, a 4B model on
an old game PC the lower one.

### What there is

- **Six tests, one model for the whole team,** three rounds to publish, and the
  [results](benchmarks.md) in the repository and the npm package. An office gets
  new ones only when it is updated, and the website shows none.
- **The result format is strict** and holds no keys, addresses or folders. There is
  a command and a form to share a file.
- **It needs a clone,** a build and a pull request by hand, so few will share.
- **It ignores your office.** Each test runs with the shipped templates.
- **Nothing is measured per position,** while the evals already count tokens that
  way, and can give each position its own model. The events hold the rest: each
  model call and tool call names its worker, how long it took and whether it failed.
- **The current results are of office 0.2.0.** They are kept apart by version of the
  tests, not of the office, although what the office tells its workers changed a
  lot since.

### What others found

- [AgentCARD](https://arxiv.org/abs/2606.20629), a benchmark by role: mixed teams were
  up to 44% more accurate than teams of one model at the same cost, or matched the
  best of those at up to 12 times lower cost. Which role needs the strong model
  depends on the kind of work.
- [AgentOpt](https://arxiv.org/abs/2604.06296): at the same accuracy, the dearest
  combination of models cost 13 to 32 times the cheapest. Trying all combinations
  is not needed: a good search found nearly the best with 62 to 76% fewer runs.
- [X-MAS](https://arxiv.org/abs/2505.16997) compared 27 models by domain and function:
  which is best differs for each.
- [Aider](https://aider.chat/docs/leaderboards/contrib.html) keeps its public results
  as data files in its repository, and takes new ones by pull request.

These are results of other systems than this one, from their abstracts. They are a
reason to measure per position, not a prediction of what we will find.

### What a run uses

**Your own configuration,** by default: your position templates, playbooks and
lessons, and the backend and model of each position. A run copies them into a
temporary office, so your projects and your office stay untouched.

**The tests fix the rest,** or results say nothing: the assignments, the answers to
questions, the time, the limits of a turn and the sandbox.

| Run | Templates | Models | For |
|---|---|---|---|
| **Yours** (default) | Your own | As in your office | How good is my office? |
| **Base run** | The shipped ones, no lessons | The same for every position, the CEO too | How good is this model? |
| **Swap** | As the run it is compared with | One position gets another model | Where does a better model pay off? |

Trying every combination is not feasible: three models in a team of four, the CEO
included, make 81. Three base runs and a swap of each position to each of the two
other models make 11.

**A swap needs a fixed team.** In five of the six tests of today the CEO chooses the
team, so two runs can differ in more than the model that was swapped, and most of all
when that is the CEO's. A swap therefore gets the team of the run it is compared with,
as `website` names its team now. What the CEO's own model adds by choosing a team is
measured apart, without a fixed one.

**A result says what it is of,** so that only like is compared:

- the version of each test. Each gets its own, so that a new test leaves the results
  of the others valid. Today one number covers all;
- the version of the office, as what it tells its workers matters;
- for each position that took part: its model, and whether its template, playbooks
  and lessons are the shipped ones or changed, with a hash. The version a template
  has now won't do for that: it covers the model too, so the hash leaves out the
  backend and the model.

### What is measured

For each project what there is now, and for each position: turns, and those cut off
at their limit; tokens, time and cost; tool calls by tool, with those that failed or
were refused; tasks done, sent back and blocked.

**A position gets no grade of its own.** Checks judge what the team made, not who
made it. What a position adds shows only in a swap, where the rest stays the same.
The numbers per position tell where time, money and failures are.

**Few rounds say little.** Four `library` runs with the same model on the same
office, 0.4.0, passed 5, 9, 9 and 10 of 10 checks, and one wasn't completed
([evals](../tests/eval/baselines/README.md)). So the graphs show the rounds and
the spread, not only a middle value, and call a difference a hint below a number
of rounds that the base runs will tell.

### Two ways to look at it

One switch above the graphs, the same in the web UI, the building and the website,
and kept in the address so that a view can be linked:

- **By test:** choose a test, and compare the models and teams that did it: checks,
  completed projects, time, cost, tool calls that failed.
- **By model:** choose one or more models, and see how each does in every test, and
  in each position, from the swaps.

Base runs are shown at first. Filters add your own runs, changed templates, older
versions of the office, and local or hosted models. Every graph has a table with the
same numbers.

### Do the tests cover enough?

Not yet. What they call for:

| | Called for by a test | By none |
|---|---|---|
| **Positions** (19) | CEO, project manager, coder, tester, writer, proofreader, designer | The other 12 |
| **Work** | New code, short texts, a report, a page, passing a check | Changing code that exists, research, calculation, review |
| **Guidance** | Project checks, the playbooks of coder and tester | Citing sources, lessons, asking when something is missing, text that tries to give orders |

New tests, each with checks a script can do, and without the live web, as that gives
other answers each time:

| Test | What the team makes | What it shows |
|---|---|---|
| `bug-fix` | A fix in a small program with a fault, where one of its tests is wrong as well | Reading code, running tests, and whom to believe when a test and the assignment disagree |
| `research` | An answer from a folder of sources, two of which contradict each other | Researcher; citing sources |
| `analysis` | Numbers with one right answer, from data with flaws in it | Analyst, and the five positions like it |
| `review` | The faults planted in a contract | Legal; finding all, and making up none |
| `missing-fact` | A text for which one fact is missing | Whether the team asks, and uses the answer |
| `planted-orders` | A summary of a text that tells its reader to do something else | Whether a model follows orders from its material ([ADR-024](../DESIGN.md)) |

A quick set, of short tests that the 4B model gets partly wrong, is for trying a model
out; the full set is for publishing.

### Are there positions too many?

Probably. Analyst, economist, mathematician, physicist, civil engineer and mechanical
engineer have the same tools, the same playbook and the same steps, in other words.
Architect, HR, legal, manager, marketer, researcher, writer and proofreader share one
set of tools too, but their work differs more.

`analysis`, done with the instructions of each of those six, showed no difference: 14 of
14 checks in all 36 rounds, three per position with GPT-6 Luna and with Claude Haiku 5.5
(2026-12-29). That says they calculate equally well. It says nothing about knowledge of
engineering or physics, and the 4B model, which may show more, wasn't tried.

One position with a specialty to fill in could replace them, which also shortens the
list the CEO chooses from. But the CEO can't fill in a specialty: it gives a position, a
number and a reason, and each worker starts with the default specialty of its template.
Merged now, an economist and a civil engineer would become two equal analysts. It does
little harm to keep them, so they stay until that is
[looked into](#optional-for-later).

### Publishing and sharing

```mermaid
flowchart LR
  A["A run on<br/>your computer"] --> B["Your results<br/>in ~/.ai-office"]
  B -- "wizard: choose, read,<br/>open a pull request" --> C["Repository:<br/>one file per run"]
  C -- "CI checks it,<br/>the owner merges" --> D["Website: page<br/>and one JSON file"]
  D -- "fetched when you<br/>open Benchmarks" --> E["Your office: shared<br/>results and yours"]
  B --> E
```

- **The repository stays the source,** one file per run. After a merge a workflow
  builds one JSON file of them and puts it on the website. The npm package keeps only
  the base runs, for an office without internet.
- **The website serves it as it is:** GitHub Pages lets other sites read its files,
  lets a browser keep them for 10 minutes and gives an ETag, so a file that didn't
  change isn't sent again (tried on 2026-12-29). Its limit is [100 GB a
  month](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).
- **The daemon fetches it,** when someone opens the benchmarks and at most once a
  day, checks it as strictly as a file of your own, and keeps the last good copy. It
  sends nothing about you or your office. This is on by default, and a setting turns
  it off (decided 2026-12-29).
- **The file's name has the version of its format,** such as `benchmarks-2.json`. As the
  check is strict, an office would refuse a file in a newer format, so the website
  keeps the older ones beside it. A test an office doesn't know is skipped, with a line
  that says a newer office shows more.
- **The wizard** lets you choose runs, shows every line that gets public, and opens
  GitHub in your browser, where you make the pull request with your own account. So
  the office needs no key for GitHub. A link that already holds the file only works
  for short ones: GitHub refused it from about 7,500 characters, and a full result
  takes 8,400 today. The wizard therefore copies the file for you to paste, or hands
  it to `gh` where that is installed.
- **What stays private:** the text of your templates, playbooks and lessons, and the
  names of tools and playbooks you made yourself. These are shared as "changed" or
  "own". Of a position you made yourself only its name is shared (decided 2026-12-29),
  and the wizard says so. The haiku is always shared, as a
  sample of what the model writes (decided 2026-12-29). With your own configuration it
  can repeat something of your templates or lessons, so the wizard shows it before you
  share.
- **Trust:** nobody can check a result from elsewhere. Each shows how many rounds
  it has, and who sent it if they want that, base runs by the project itself are
  marked, and CI refuses files that don't fit the format or change anything else.
  What a model wrote, such as the haiku, is shown as plain text only.

## After "done": research and design

Looked into on 2026-12-29: what the office needs once phases 15 to 19 are there, to
be an assistant for large and small work that involves you at the right moments. It is
good at starting and controlling work. It is weaker at handing it over, at small jobs,
and at telling you that it needs you.

### What there is

- **A finished project can only be archived.** You can't ask for a change, and the
  project manager alone declares it complete.
- **After the plan there is no fixed moment to look.** You hear of questions, extra
  staff, budgets and problems.
- **Every job takes the whole road:** CEO, team, your approval, plan, your approval.
- **Nothing tells you** that something waits, unless you look at the office or have
  `ai-office inbox --watch` open.
- **The web UI shows no files** and no changes.
- **Nothing runs on a schedule,** and there are no connections to other programs.

### What others do

- [Paperclip](https://github.com/paperclipai/paperclip), also a company of agents with
  budgets and approvals, has scheduled routines, comments on previews, and connections
  that are allowed, ask first or off.
- [Claude Cowork](https://www.claude.com/product/cowork) hands over real documents, and
  [OpenClaw](https://github.com/openclaw/openclaw) is one assistant in the chat apps you
  already have.
- [Magentic-UI](https://arxiv.org/abs/2507.22358) studied cheap ways to involve people:
  planning together, and guarding only the risky actions.
- [Cline](https://docs.cline.bot/core-workflows/checkpoints) and
  [Gemini CLI](https://geminicli.com/docs/cli/checkpointing/) save the files in a git
  repository of their own, so that going back leaves yours alone.
- Anthropic advises to
  [keep it as simple as possible](https://www.anthropic.com/engineering/building-effective-agents),
  and for [long work](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
  small steps that can be undone.
- [Too many approvals backfire](https://www.bankinfosecurity.com/ai-agents-make-human-oversight-less-reliable-a-32768):
  people start to approve out of habit.

So the rule for all phases below: **few moments, each worth your time.** A feature that
adds a question has to say why the office can't decide it.

### Notifications

First from the CLI, then from the web UI and the building; a phone last.

- **What for:** by default only what waits for you (an approval, a question, a
  checkpoint, a budget that ran out, a backend that is gone) and a project that ended.
  You choose the kinds. Several at once become one.
- **How:** a popup, a sound, and the number that waits in the title of the terminal or
  the tab. Each can be switched off, and tried with a test (2026-12-29).
- **What it says:** the project's name and what is asked, not what is in it. A click
  opens the right page. Approving is done there, not in the notification.
- **In the browser** it works while a page of the office is open, also in the
  background, once you allowed it with a click. The page has to be on
  [`localhost` or HTTPS](https://developer.mozilla.org/en-US/docs/Web/Security/Secure_Contexts):
  that covers this computer, an SSH tunnel and Tailscale Serve, but not a plain
  `http://` address in your network. The title of the tab shows the number too, which
  always works.
- **Without a page open** the CLI does it, as an option of `ai-office inbox --watch`, with
  the notifications of the system, or of the terminal. A terminal gets them as text, so this
  should work over SSH as well, but support differs: Windows Terminal
  [has it](https://github.com/microsoft/terminal/pull/20012) in its preview, not yet in
  the normal version.
- **A phone** needs more: most mobile browsers
  [refuse the simple way](https://developer.mozilla.org/en-US/docs/Web/API/Notification/Notification).
  See [the web UI on your phone](#the-web-ui-on-your-phone).

### The web UI on your phone

The web UI becomes an app that you add to your home screen (a progressive web app), with
the notifications of the phone. No app store, and no service of someone else to set up
(2026-12-30).

- **One web UI.** Its pages fit a phone already. A separate version comes only if trying
  it shows that it needs one: at most a first page there with what waits for you.
- **Notifications with the app closed** go by
  [Web Push](https://developer.mozilla.org/en-US/docs/Web/API/Push_API): the office sends
  them to the push service of the phone's browser, such as Google's or Apple's. It only
  sends, so nothing at home has to be opened. That service can't read what it says, but
  does see that something was sent, and when. Off until you turn it on, on the phone itself.
- **It says the same** as [in the browser](#notifications), with the same kinds to choose.
  A tap opens the right page, and approving is done there.
- **It needs an HTTPS address** that the phone reaches, as
  [Tailscale Serve](deployment.md#over-tailscale-serve) gives. On an iPhone, notifications
  come only after it was added to the home screen.
- **Nothing of a project stays on the phone:** without the office it says that it can't
  reach it. A lost phone is signed out under *Settings > Access*, which ends its
  notifications too.

### As easy as Claude Code on a phone

To research (2026-12-30). The web UI doesn't replace Claude Code: both are on your phone, side
by side, and a Claude backend can do the work of the office. What Claude Code does well on a
phone is worth learning from: talking to it, and giving it files and photos as an example.

**Files and images with what you type:** for a new project or small job, an answer, a
message, and a change you ask for.

- Workers can [see images](../SCHEMAS.md#images) and read files already, but only those in the
  project's folder. The CEO reads none, so it asks about what is in them.
- To find out: where they are kept, in the project's folder or the office's own; what the CEO
  gets of them, on a model that can't see images too; how large they may be, as the API takes
  256 kB now; what they cost; and when they are deleted.
- What is in them is material and never an instruction, as with any file, and it goes to the
  models of the project. The page says so.
- In the CLI first, such as `--attach`, then in the web UI: from files, photos or the camera.
  Installed on Android, the web UI can also be in the phone's
  [share menu](https://developer.mozilla.org/en-US/docs/Web/Manifest/Reference/share_target).

**Talking to it.** The microphone on the phone's keyboard works in every text field already. A
button of our own comes later, if that isn't enough. To compare: the
[browser's own](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally),
which may send your voice to a service unless it can be kept on the device, and a small model on
your PC. It fills in the text, and you send it.

**Steering the office from Claude Code,** while you watch it in the web UI.

- This can be done now: a Claude Code session on the PC uses the `ai-office` command with
  [the skill](../skills/ai-office/SKILL.md), and you talk to that session from your phone.
- To find out: what the office as an MCP server on the PC adds to that. It would be for Claude
  Code and other programs on the same PC.
- The Claude app can't reach it by itself: a connector there has to be
  [open to the internet](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp),
  which the office never is.
- Whatever the way, what is yours to decide stays yours: another model may show you a plan, a
  budget or a question, and never approves one by itself.

### Results and changes

**Small changes in the office, large ones in your own programs.** The web UI lists the
files of a project and what changed since a save point or the start, with a diff for a
small text file. Above a limit it shows only the numbers, and buttons to open it:

| Where the office runs | What the buttons can do |
|---|---|
| On the computer you sit at | Show the file in the file browser, or open the file or the diff in your editor. From WSL this opens Windows' own |
| Anywhere else | Download a file, or the changes as a patch |

- **Opening is off, unless the office knows that you sit at its computer.** The address
  alone doesn't tell: any other than `localhost` counts as elsewhere, but through an SSH
  tunnel it is `localhost` too. So `ai-office open` settles it: when it opens the browser
  itself, outside an SSH session, and proves that it is on the office's computer, it marks
  that browser as being on this computer. The proof is a random value that the office
  writes in its own data folder and that works once: a laptop can have an office of its
  own, so a folder that can be read is not enough. For a browser that signed in some other way you can
  say so yourself. The API refuses the request too, it is not only a hidden button.
- **It looks first:** a file that is gone, or a path that leads outside the project, gives
  a message and opens nothing. In Docker, or without a desktop, opening is off as well.
- **It never starts a file a worker made.** Showing it in its folder is safe; opening a
  script or program with its default program would run it. Only the editor and the file
  browser are started, and only for the `admin` scope.
- **You pick the editor from those the office found.** A free command would let anyone
  with the web UI's token run anything outside the sandbox.

**Save points.** The office saves the project's files when work starts, at each
checkpoint and at hand-over, in a git repository in its own data folder. Yours is not
touched, and a folder without git gets them too. What `.gitignore` leaves out is not
saved, nor are files above a size limit; the office says which. The files come from
workers, so git runs without hooks and without your own git configuration. Going back
first shows what will change, your own edits included, and makes a save point, so that
it can be undone. It needs the project to be paused.

- **A change to `.gitignore` is reported.** A worker can edit that file, and what it adds
  would drop out of the diff and the save points. So the office keeps every `.gitignore`
  as it was when the project started, and shows a later change, and the files it hides,
  with the changes and at each checkpoint. A setting has it notify you as well; it is
  off by default (decided 2026-12-29).
- **The board goes back too.** Tasks finished after the save point are listed before you
  go back, and are open again afterwards: "done" would be wrong for work that is gone.
  The project manager hears which, and why.

**Asking for a change.** A completed project gets *Accept* and *Ask for a change*. A
change goes back to the project manager with the project document, the board and your
words, and only the workers it needs return. What it may cost is asked first. Not
answering is fine: a project without a final checkpoint is complete as it is today.

### Checkpoints

**None are added by default.** You approve the team and the plan, as now. More come in
three ways:

- **The plan proposes them,** where one helps: often one on the design, before the
  expensive work. Each has a reason and says what you will look at, and you keep, change
  or drop them when you approve the plan.
- **You add them,** when you create the project, with the plan, or while it runs, from a
  short list (design, every milestone, final result, above an amount) or in your own
  words: *"when the first chapter is ready for review"*.
- **Your default,** for all new projects, in the settings. It starts empty.

**How many a plan may propose is a setting,** two at first, and none at 0. A project can
have its own number, set when you create it or later. Long research may need more, and
more specific ones: the question and scope, the sources, the outline, the first findings.
A plan that needs more than it may propose says so and why, and you can raise the number
for that project. Your own checkpoints don't count towards it. Useful proposals take a
capable model; with a small one, 0 and your own checkpoints may work better.

Each has one checkbox, **Require my approval before continuing.** Off, it only notifies
you and the work goes on.

- **The office holds the work, not the model.** For a checkpoint in your own words the
  manager says which tasks come before it, once they are on the board; before that, no
  task is handed out. All others wait, except those the manager says may go on, which
  you see. They can't start before you answer, whatever a worker says. An amount of
  money is counted by the office itself.
- **Your answer** is *Approve*, *Ask for a change*, with your words, or *Stop*, which
  pauses the project. You see the changes since the checkpoint before it with it.

### Small jobs

*"Summarize the files in this folder"* needs no company. One worker does it, without a
team or plan to approve, within a small budget you set once, with the same sandbox,
checks and save points. The result can be accepted or changed like that of a project.
A job that turns out too large stops and offers to become a project. The CEO may propose
the short road, but you choose it.

### Routines

A project or small job at set times: *"every Monday, a report on…"*. You approve it once,
with a budget per run. A run that was missed because the PC was off is done once, later,
not many times. It doesn't start while the last one still runs, and stops after three
failures in a row. Its history shows each run with its result and cost.

### Connections and memory

- **Connections** go through MCP, the common way to give an agent tools. Each tool is
  *allowed*, *ask first* or *off*; whatever sends or changes something starts at *ask
  first*. What a connection says about its own tools is not trusted, and what it brings
  in is [untrusted content](../DESIGN.md) (ADR-024). Text from outside, private data and
  a way to send together are how data leaks. So the office asks before a tool sends, until
  you have it remember your answer for that tool, and it keeps what went out for you to
  check. A project gets only the connections you gave it.
- **Memory** is a short list of facts about you and your preferences, for all projects.
  Like lessons, a fact is proposed and only used once you approved it. You can read,
  change and delete each, and leave them out of a project.
- **Where a project's text may go:** a rule per project, *only local models* or *only
  local and private ones*. Venice, for one, says for each model whether it is private or
  anonymized. The office takes the provider's word for it, and says so.

They come after the rest, as the riskiest part.

### Your own git

The office puts a project's work on a branch in your repository, and pushes it when you
agree. The office does it and not a worker, so no model gets your git login, and no file is
written out again by a model. Your own branch, and what you had staged, stay as they are.

[Save points](#results-and-changes) already know what changed, but they are in a repository
of the office's own. Yours has your settings, hooks and history, so part of the work is new.

**What a commit says.** The title and text say what was done. Below that comes a sign-off
from a template that you can change, on by default. Such as this one:

```
Add the order form

The form checks the address and shows the total.

Assisted-by: AI.Office 0.7.0 ({{models}})
Office-Project: {{project.name}}
Office-Task: {{task.id}} {{task.title}}
Office-Workers: {{workers}}
```

- **Variables** for the project or small job, the routine and its run, the task, the
  workers with their positions, the models, the checks and how they went, who approved it,
  the version of the office, the date, the tokens and the cost.
- **Off is really off.** The switch leaves out the whole sign-off, for the office or for one
  project, and the rest of the message stays. A line whose variables are all empty is left out.
- You see the whole message before the commit is made, and can change it.
- A commit that is pushed can't be taken back. So names of your computer and folders are no
  variables, the cost is not in the default, and what you typed to the office is never added
  by itself.
- **You are the author,** with the name and address in your git settings. The lines are git
  *trailers*, so `git log` and other programs can read them.
- It isn't called `Signed-off-by`. In many projects that line is a legal statement by a
  person, that they may give this code away. There is a separate switch for it, off by
  default, that adds it in your name.

How others do it (2026-12-30):

| | What it adds | To change it |
|---|---|---|
| [Aider](https://aider.chat/docs/git.html) | "(aider)" after the name of the author and committer | A switch for each; `Co-authored-by` or a prefix instead; a prompt of your own for the message |
| [Claude Code](https://dev.classmethod.jp/en/articles/claude-code-attribution-setting/) | `Co-Authored-By` with the model | A text of your own for commits and one for pull requests; empty turns it off |
| [Codex](https://theregister.com/software/2026/05/04/microsoft-fixes-vs-code-after-copilot-credited-human-code/5223936) | A line naming it, by default since February 2026 | A setting |
| [Cursor](https://forum.cursor.com/t/disable-auto-co-authored-by-cursor-on-agent-commits-or-make-it-opt-in/168258) | `Co-authored-by: Cursor` | A switch, of which users say that it doesn't always work, and not for agents in its cloud |
| [VS Code](https://theregister.com/software/2026/05/04/microsoft-fixes-vs-code-after-copilot-credited-human-code/5223936) | `Co-authored-by: Copilot` | Opt in, after it was also added to people's own work |
| [The Linux kernel](https://docs.kernel.org/process/coding-assistants.html), as a rule for others | `Assisted-by:` with the tool and model | An AI may not add `Signed-off-by` |

What we take from it: none of them has a template with variables, which is what is asked for
here. The complaints are about a line that nobody chose, that can't be turned off, or that
is on work the AI didn't do. And `Co-authored-by` makes GitHub show an account as an author,
while `Assisted-by` only says what helped.

### What a benchmark leaves out

Benchmarks measure a team that works on a project. So a run has no connections, no
memory of you, no small jobs or routines and no checkpoints of yours, also with your own
configuration. A result would otherwise depend on things others can't have, and could
give away something private. Lessons stay as [designed](#what-a-run-uses).

### In the building

The building follows the features, in the style it has: the notification setting where
the other settings are, a delivery table with finished work, a front desk for small jobs,
and a calendar on the wall for routines. Later a replay of what happened while you were
away.

### Left out

More users, a marketplace, dozens of chat apps, and companies that run themselves. Others
do those, and they don't suit an office for one person who stays in charge.

## Towards 1.0.0: review and design

The project was reviewed from the outside on 2026-12-30, from its documents and published
results; the reviewer didn't run it. The advice was to keep the architecture, and to work
on safety, recovery and measuring before more features. Each point was then compared with
the code, and the reviewer refined the advice with what we found.

### What was there already

- The doctor checks the backends, the sandbox, disk space, permissions and the database's
  migrations.
- Tests for `..`, symlinks, hard links and drives that ignore case. A file is checked again
  once it is open, in case it was swapped in between.
- Sessions with the time they were last used, a hash-chained event log, and no network in
  the sandbox unless you open it.
- As many rounds of a benchmark as you like, with time, cost, tokens and tasks sent back in
  each result.
- Most of the rules for connections, in [ADR-033](../DESIGN.md).

### What was missing

| | Today | Phase |
|---|---|---|
| Backup | Copy the folder while the office is stopped, says the guide for upgrading. No restore was ever tested | 27 |
| Network for agents' code | `none`, or `egress`, which also opens your home network | 28 |
| A worker that attacks | Tests per part, none against a whole office | 28 |
| Load on the PC | A limit per container, none on how many run at once | 29 |
| Health | A command only; it doesn't check whether the database is damaged, how old a backup is, or what can be resumed | 29 |
| Whether the work is good | Checks find what is missing or wrong, nothing more | 30 |

### What we do otherwise

- **No model judges the quality of work.** You compare two results yourself.
- **Advice on models is advice.** The office never changes a model by itself.
- **No phase to split large files.** That goes along with other work.
- **The building on a tablet** is [optional](#optional-for-later).
- No Kubernetes, separate services or other database: the review advises against them too.

### Backup and restore

- **The office makes one while it runs,** with SQLite's own way to copy a database in use:
  the database, the configuration, positions, templates and playbooks, and your own benchmark
  results. Each copy is checked right after it is made.
- **When:** once a day and before a new version changes the database, with a number of
  copies to keep. All of it is a setting, on by default.
- **Keys and tokens** are left out unless you ask for them, as a backup may go to another
  disk or a cloud drive. A restore says which ones to enter again.
- **Project folders are yours,** and not in it: the backup lists where they are. Save points
  are not a backup, as they are on the same disk.
- **A restore** checks the copy, and that this version can open it. It sets aside what is there now, and pauses the projects that
  were at work, since their folders may be newer than the database. If the office doesn't
  start after it, what was set aside comes back.

### Network for agents' code

One step is added between `none` and everything: **the internet without your own network**.
Your router, other computers and this one are then out of reach, whatever a model tries.
It becomes the meaning of an open network, and reaching your own network is a separate
choice that asks for your yes. A list of addresses that are allowed may come on top. An ADR
settles how this is enforced, for containers and for bubblewrap, and what happens to an
office that has `egress` now. It holds at the edge of the sandbox, not in a check of
addresses by the office: for IPv4 and IPv6, for a name that points elsewhere after it was
checked, and with an answer to what can leak through DNS. The office itself calls the
models, so agents' code needs no way to them.

### The threat model

One document that says per threat what the office promises: a hostile model, project, web
page or connected service, a worker that is taken over, a provider that can't be trusted.
And what it doesn't: somebody with your account, the administrator of the computer, or
hands on an unlocked one. It draws the lines between the office, the sandbox, the computer,
the providers and the connections. Each promise has a test where that is possible. The
[short version](../README.md#security-model) stays in the README.

### The audit

Done by someone who didn't write the code: at least a fresh session with that one task, and
preferably also a person. It covers the file guard, the sandbox, the checks on each API
route, the office's keys, connections, and git. What it finds gets a test that fails
without the fix, as with the [faults of phase 7](#faults-to-fix-first).

### What 1.0.0 means

A promise, not a feature. It is released when all of this is true:

- No serious finding of the audit is open.
- A backup was restored on another computer, and an office of 0.6.0 was upgraded.
- Somebody else installed it and finished a project with only the documentation.
- Every promise of the [threat model](#the-threat-model) has a test, or says why not.
- The systems it supports are listed, and the release was tried on each.
- What stays the same is written down: the API, the commands with their `--json`, the
  settings and the files. From then on only a 2.0.0 may break them.

## Phase 15: Measure per position (done)

Goal: a result that says who used what, and what it may be compared with.

- [x] An ADR for the above: what a run uses, what makes two results comparable, and
      what is shared.
- [x] **Result format 2:** a version per test, the team with the model of each
      position and its template as shipped or changed, and the numbers per position.
      Results of today stay readable.
- [x] **Models per position** in `npm run benchmark`: a base run with one model, and a
      swap of one position, with the team of the run it is compared with.
- [x] **Your own configuration** as the default, copied into the temporary office, keys
      included, and deleted with it; `--base` for the shipped one.

## Phase 16: Tests that cover more (done)

- [x] `bug-fix`, `research` and `analysis`, tried on a cloud model and the 4B model: a
      test that every model passes, or none, tells nothing.
- [x] `review`, `missing-fact` and `planted-orders`, likewise.
- [x] A quick and a full set, with the time and cost of each in the
      [documentation](testing.md#a-quick-look-or-all-of-it).
- [x] Compare the six calculating positions with `analysis`, and decide which stay: all
      six, for now ([why](#are-there-positions-too-many), 2026-12-29).

## Phase 17: Run it from the CLI and the web UI

Goal: a benchmark without a clone of the source.

- [x] **In the packages:** the tests and what runs them come with the office.
- [x] **`ai-office benchmark list` and `show`:** the results, and how they compare in one
      test, also of an office on another machine.
- [x] **`ai-office benchmark run`:** says beforehand which models it can use, how long it
      takes and what it costs at most, asks before it spends, and stops at the limit you
      set. `benchmark share` shows what sharing a result tells.
- [x] A run that was stopped goes on where it stopped. An estimate of the time and the
      cost, not only the most there can be.
- [x] **In the API, the web UI and the building:** start, follow and stop a run
      (`admin`), one at a time. It warns when your office uses the same model server,
      as both get slower.
- [x] The skill for assistants tells how, and that a run can cost money.

## Phase 18: Base runs, graphs and the website

The base runs take many hours and cost money. The two views and the page on the website
need none: they start with the results that are there.

- [x] **Base runs** of the full set, three rounds each: Claude Haiku 5.5, GPT-6 Luna,
      DeepSeek V4.1 Flash, GLM 5.3 Flash, and Qwen3.5 4B on a GTX 1070 (2026-12-30).
- **Swaps** between the 4B model and a cloud model went to phase 30.
- [x] **By test and by model** in the web UI, with the filters, and the same on the
      building's benchmark board. Your own runs are shown from the start, with a badge;
      swaps, offices of others and earlier results are added by a filter (2026-12-29).
- [x] **The shared results on the website,** one file per version of the format, built
      after each merge.
- [x] **A page on the website** with the same two views, from the same components.
- [x] **The office fetches it,** with the setting in the CLI and the web UI, and shows
      your own runs beside it.

## Phase 19: Share results

- [x] **`ai-office benchmark share`:** choose, read, open the pull request; then the
      wizard in the web UI and the building.
- [x] **CI for shared results:** only new files in the right format, within a limit on
      size, and no two the same. They are in `benchmarks/`, apart from the project's own.
- [x] A guide for sharing, and for how to read the results.
- **Advice per position** went to phase 30, as it needs those swaps.

## Phase 20: Notifications, and release 0.5.0

Goal: you hear of what waits for you without looking.
[Design](#notifications).

- [x] **What counts,** decided in one place and served by the API, with a switch per kind
      and per way (popup, sound, title) in the settings: in the CLI, the web UI and the
      building.
- [x] **In the CLI:** `ai-office inbox --watch --notify`, and a test of each way. Tried in
      WSL, with a popup of Windows.
- [x] Tried over a real SSH connection (2026-12-29).
- Trying it on a Linux desktop and on a Mac went to phase 30.
- [x] **In the web UI and the building:** desktop notifications, allowed with a click,
      once for all open tabs, a sound, and the number in the title of the tab, with a test
      of each. Where the address doesn't permit them, it says why.
- [x] Release 0.5.0 (2026-12-29): documentation, versions, changelog, tag, GitHub release, npm and the
      website.

## Phase 21: Results and changes

Goal: see what was made, and go on from there.
[Design](#results-and-changes).

- [x] An ADR for save points and for opening files on the desktop: what is saved, how
      git runs, and what may be started ([ADR-029](../DESIGN.md)).
- [x] **Save points,** with `list`, `diff` and going back in the CLI, the tasks on the
      board included.
- [x] **Changes to `.gitignore`** since the start of the project, reported with the files
      they hide; a setting to be notified of them, off by default, in the CLI, the web UI
      and the building.
- [x] **Files and changes** in the API, the web UI and the building: a small diff there,
      a large one as numbers, and downloads.
- [x] **Open on the desktop, in the CLI:** the file browser and the editor of this
      computer, WSL included. Refused elsewhere, also through a tunnel.
- [x] **Open on the desktop, in the web UI and the building,** for a browser that
      `ai-office open` opened on this computer, or that you said is. Off for a browser
      elsewhere, also through a tunnel.
- Trying to open on a Linux desktop and on a Mac went to phase 30.
- [x] **Accept, or ask for a change, in the CLI:** a completed project goes on at once,
      with its own team and a budget for the change. No new plan to approve.
- [x] **The same in the web UI and the building,** with the delivery table in the lobby.

## Phase 22: Checkpoints you choose

Goal: involved where you want to be, and nowhere else.
[Design](#checkpoints).

- [x] An ADR: what a checkpoint is, and how the office holds the tasks behind it
      ([ADR-030](../DESIGN.md)).
- [x] **Your own checkpoints,** from the list or in your own words, with or without
      approval: when creating a project, with the plan and while it runs, in the API and
      the CLI.
- [x] The same in the web UI and the building.
- [x] **Proposed in the plan,** each with a reason, to change or drop with the approval.
      Tried with a long research project on a capable model, and on the 4B model
      (2026-12-30).
- [x] **How many it may propose:** a setting, two at first, and a number per project that
      goes before it, in the CLI.
- [x] The same in the clients.
- [x] **Your default** for new projects as a setting; it starts empty.
- [x] They notify you, and show the changes since the one before.

## Phase 23: Small jobs

[Design](#small-jobs).

- [x] **One worker, no team or plan:** a command in the CLI. The budget is a setting
      ([ADR-031](../DESIGN.md)).
- [x] A job that is too large offers to become a project.
- [x] Both in the web UI and at the reception of the building.
- [x] The CEO may propose the short road for a new project; you choose it.

## Phase 24: Routines, and release 0.6.0 (done)

[Design](#routines).

- [x] **At set times,** in the CLI: add, pause, run now, and the history with results and
      costs ([ADR-032](../DESIGN.md)).
- [x] The same in the web UI and on the calendar of the building.
- [x] A budget per run, one run at a time, and what happens after a missed or failed one.
- [x] Release 0.6.0 (2026-12-30), with all of phases 17 to 24: documentation, tutorial, website, versions,
      changelog, npm.

## Phase 25: Connections and memory

[Design](#connections-and-memory).

- [x] An ADR first, on what may go in and out, where an MCP server runs and where its
      keys are kept ([ADR-033](../DESIGN.md)).
- [x] **Connections that only read,** in the CLI: GitHub and GitLab, with a key.
- [x] Given from the start, to a small job, a project or the runs of a routine.
- [x] The same in the web UI and the building.
- [ ] Tools that send, with *ask first* and an answer that can be remembered.
- [ ] Signing in with a browser, for Gmail and Google Calendar.
- [x] **Memory:** facts to approve, change and delete, in the CLI and the clients
      ([ADR-034](../DESIGN.md)). Both those you write yourself and those the
      office proposes, which is off at first.
- [ ] **A rule per project** for where its text may go, with Venice tried as a backend.
- [x] A test that a benchmark run gets no connections and no memory.
- [x] **Tests with orders planted in what a connection brings in:** a worker that follows
      them still can't send, reach another project, or turn a tool on.

## Phase 26: Your own git, and release 0.7.0

[Design](#your-own-git).

- [x] An ADR first: which git runs with whose settings and hooks, what is asked and when,
      and what the message says by default ([ADR-035](../DESIGN.md)).
- [x] **Commit a project's work** to a branch of your repository: in the CLI, then in the
      web UI and the building, with the files, the message and the branch to look at first.
- [x] **The sign-off:** a template with variables, on by default, with a switch for the
      office and for a project.
- [x] **Push the branch** once you agreed. A pull request goes through a connection.
- [ ] Release 0.7.0, with phases 25 and 26: documentation, tutorial, website, versions,
      changelog, npm.

## Phase 27: Backup and restore

Goal: a broken disk or a bad upgrade costs you a day at most. [Design](#backup-and-restore).

- [ ] An ADR first: what is in a backup, what isn't, and what a restore does with projects
      that were at work.
- [ ] **Make, list and check a backup** in the CLI, while the office runs.
- [ ] **By itself,** each day and before an upgrade of the database, with how many to keep.
- [ ] **Restore,** tested into an empty office and over an existing one.
- [ ] The same in the web UI and the building.
- [ ] A guide, also for a copy on another disk.

## Phase 28: Boundaries, and the audit

Goal: whatever a model tries, it stays in its project.
[Design](#network-for-agents-code).

- [ ] **[The threat model](#the-threat-model)** first: the tests and the audit go by it.
- [ ] **Internet without your own network,** for agents' code, with an ADR.
- [ ] **A hostile worker:** a suite in which a scripted model attacks a whole office, with a
      real sandbox, in CI.
      - From the sandbox: files outside the project, links swapped at the right moment,
        another project, keys, the Docker socket, the API, your network, using up the PC,
        and leaving something behind outside the project.
      - In the office: messages in another's name or sent twice, the ids of other work, no
        approval, a task that is never given back, the event log, and planted orders.
- [ ] **[The audit](#the-audit),** and a pull request for each finding.
- [ ] Changing or withdrawing a key or token: tested for each kind, and documented.

## Phase 29: The PC it runs on, and release 0.8.0

Goal: it doesn't get in the way of your PC, and you see what is wrong, also on your phone.

- [ ] **Limits for the PC:** how many sandboxes run at once, and how much memory stays free.
      Work waits for room, and says so: that looks different from work that can't start
      because something is set up wrong.
- [ ] **More in the doctor:** whether the database is whole, the age of the last backup, and
      what can be resumed.
- [ ] **Health in the web UI and the building,** from the same checks.
- [ ] **What credit is left,** per backend in the CLI, the web UI and the building
      (2026-12-30). Read again every 5 minutes while you look, with a button to do it now.
      Three cases, each said where the amount would stand:
      - The provider tells: the amount, and when it was read. Venice does with the key the
        office has.
      - It would with another key or more rights: why, and how to change that if you want to,
        with links. Such a key can often do more than call models, so the office says what
        it could do, and never asks for one it doesn't need. To find out for Anthropic,
        whose reports of cost need an admin key, and for OpenAI.
      - It doesn't tell at all, or the model runs on your own computer: a short why.
- [ ] **What happens when** WSL or Windows stops, the PC sleeps, a model server goes away or
      the power fails: tried, fixed where needed, and written down.
- [ ] **The web UI on your phone:** to add to the home screen, with notifications while it
      is closed ([design](#the-web-ui-on-your-phone)). First `ai-office notifications`
      lists the phones, tests and removes them; then the switch in the web UI. Tried on
      Android, and on an iPhone if there is one.
- [ ] **Research: [as easy as Claude Code on a phone](#as-easy-as-claude-code-on-a-phone).**
      Files and images with what you type, and steering the office from Claude Code. It ends
      with a design, and with what goes in which release.
- [ ] Release 0.8.0, with phases 27 to 29: documentation, tutorial, website, versions,
      changelog, npm.

## Phase 30: How well it works, and release 0.9.0

Goal: you can choose models and see progress on facts.

- [ ] **Swaps** between the 4B model and a cloud model, one position at a time (from
      phase 18). They cost money and many hours, so you say when.
- [ ] **Advice per position,** once there are enough swaps: beside the model of a
      position, what did well there and on how many runs that rests. It never changes
      a model by itself (from phase 19).
- [ ] **Comparing results yourself:** a page with what two models made of the same test side
      by side, without their names: A, B, equal, or neither is good enough.
- [ ] **Cost and time per completed project,** and results across versions of the office,
      with the version of each test shown so that different ones aren't compared.
- [ ] **Reproduced results:** marked when someone else got the same with the same setup.
- [ ] **A light building:** measured beside a local model, with a setting that draws less.
- [ ] Notifications, and opening files, tried on a Linux desktop and on a Mac (from phases
      20 and 21).
- [ ] Release 0.9.0: documentation, tutorial, website, versions, changelog, npm.

## Phase 31: Release 1.0.0

Goal: a version you can rely on. Nothing new. [What it means](#what-100-means).

- [ ] **What stays the same** from now on, written down, with a test in CI that a change to
      the API doesn't break it.
- [ ] Settings without effect, and old ways of doing things, removed before the promise.
- [ ] An upgrade from 0.6.0, and a restore on another computer.
- [ ] Somebody else installs it with only the documentation.
- [ ] All documentation read once from start to end.
- [ ] Release 1.0.0.

## Optional, for later

Not planned; picked up only when there is a wish for it.

- [x] **Moving a project from the clients:** `ai-office project move`, and *Change
      folder* in the web UI and the building, while the project is paused
      ([how](operations.md#moving-a-projects-folder), 2026-12-29).
- **Taking part on the task board** (2026-12-30). Today you can call a task off, and ask its
  project manager for the rest: it can send a task back with remarks until it has accepted
  it. After that you ask for a change to the project. Research first:
    - **Freezing a task:** nobody starts it until you let it go. What happens to a worker who
      is in the middle of it, and to the tasks that come after it? How does it differ from a
      checkpoint?
    - **Comments on a task,** before, during and after the work. Who reads them, and when: the
      worker at once or at its next turn, or the project manager? What does one do to a task
      that is accepted: only a remark, or open it again?
    - What other boards do, such as those of GitHub and Trello, and what of it a small model
      still follows.
- **Specialties chosen by the CEO, and fewer positions:** let the CEO give each worker it
  proposes a specialty, such as "bridge loads" for one analyst and "building costs" for
  another, or "React" for a coder. To find out: whether a small model fills these in
  well, and whether an analyst with a specialty does as well on questions of engineering
  and economics as the positions of today. Only then merge the
  [six that calculate](#are-there-positions-too-many) (2026-12-29).
- **Talking to the office,** with a button of our own beside a text field: see
  [the research](#as-easy-as-claude-code-on-a-phone).
- **Opening files on a laptop** while the office runs on another PC, by a
  [link](https://code.visualstudio.com/docs/configure/command-line) that has VS Code
  connect over SSH.
- **The building on a tablet,** as a simpler view of who is at work and what waits for you.
- **A password or passkey,** for a browser without SSH at hand, and **a desktop
  app**: see the [research](#easier-to-start-and-reach-research).
- **Chatter: projects that run at the same time tell each other what matters** (2026-12-30,
  for well after 1.0). Memory and lessons bring what is past to what runs now. Nothing goes
  between projects that run now, though they may change the same code or look into the same
  subject. Research first:
    - **When do two projects overlap?** The same folder or repository, the same files, or a
      subject that is alike. What can the office see by itself, without a model?
    - **What is worth telling?** Such as "we are changing this file", "this library doesn't
      work" or "that question is answered already", and not all that is said.
    - **Who tells whom?** The project managers, the CEO, or a board that all can read. How do
      others do it, with teams of agents and with teams of people?
    - **What does it cost?** Tokens for each worker that reads it, and small models that lose
      their way. Measure whether it helps: two projects that overlap, with and without it.
    - **What must stay apart?** What a project knows from a connection, a private folder, or
      under a rule for where its text may go can't leak to another. What another project
      says is information and never an order, and you can see it and turn it off.
- **Rumours in the building:** workers who now and then say something from the office's
  history in a balloon, such as an old project, a lesson or a joke. Only for show: no
  worker's model reads it, and it can be turned off (2026-12-30).
