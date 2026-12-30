# Changelog

## Unreleased

## 0.7.1 (2026-12-30)

Fixes that keep your projects apart and your git safer, and three small additions. Update if you have 0.7.0.

Stop the office, run `npm install -g @svanschooten/ai-office@latest`, and start it again. The database stays as it is, so 0.7.0 can still open it.

A project where `.git` is a link, or whose worktrees lie inside a bare repository, runs no code until you change that; the message says how. Ordinary git repositories, worktrees and submodules work as before.

### Added

- **Results of finished projects:** `ai-office project results` compares them by time, time at work, cost, tokens and models.
- **What stands still:** `ai-office office doctor` names the projects that are paused or wait for you, since when, why, and the command that gets each going again.
- **Starting with a missing backend:** `ai-office start` now says that the backend of your CEO isn't set up, which file to change and how. For other settings that name one that isn't there, the log and `ai-office office doctor` say which.

### Fixed

- **Projects stay apart:** a worker's messages reach only the workers of its own project, the CEO and you. The rule for where a project's text may go now also holds for each message that a worker reads.
- **Links and git files in a project:** the sandbox and the file tools now also protect the git folder that a `.git` *file* or link leads to, and what a link named `.env`, or another hidden name, leads to in the project. See [the sandbox](SCHEMAS.md#execution-sandbox).
- **The menu on a phone** closes when you tap beside it.

## 0.7.0 (2026-12-30)

Let your workers use GitHub, your mail and your calendar, tell the office once what holds for all your work, and get the result in your own git.

- **Connections:** GitHub, GitLab, Gmail, Google Calendar or another service, for the projects you choose. What sends something asks you first, unless you let that tool go ahead.
- **Where the text may go:** for each project, to any model, to local and private ones, or to local ones only.
- **Memory:** short facts about you that every worker knows, written or approved by you.
- **Your own git:** a project's work on a branch in your repository, and pushed, once you agreed.

### Upgrading from 0.6

Stop the office, copy `~/.ai-office` to be able to go back, run `npm install -g @svanschooten/ai-office@latest`, and start it again with `ai-office start --web`. If it runs as a service, restart that instead. The first start brings the database up to date, and 0.6 can't open it after that ([how](docs/operations.md#upgrading)). The office does nothing new until you ask for it.

### Added

- **Connections:** workers can use GitHub, GitLab or another service through MCP. `ai-office connection add github --api-key -` adds it with a key of your own, `connection allow` turns on the tools you want, and `connection give` gives them to a project. `--connection` gives one from the start to a small job, a project or a routine, and `--no-web` keeps its workers off the web. Everything is off at first, a tool that changes goes off, and `connection log` shows what workers sent, with the web pages and searches. In the web UI and the building you do the same under **Settings, Tools**, on a project's page and floor sign, and in the forms for new projects, small jobs and routines. A tool that doesn't say it only reads asks first: you see all that it will send, and nothing goes out until you allow that call, on its card in the inbox or with `connection approve`, or refuse it. You can have your answer remembered for the tool, and you can add GitHub with its tools that send. See [Connections](docs/operations.md#connections).
- **Gmail and Google Calendar:** sign in with Google in place of giving a key. `ai-office connection add gmail`, or *Add a connection* in the web UI and the building, walks you through making your own Google client and signing in. It can only read unless you say otherwise. See [Gmail and Google Calendar](docs/operations.md#gmail-and-google-calendar).
- **When a service asks you something:** Google wants you to confirm it yourself before it changes an appointment. That question comes to your inbox, with the call it is about, in the web UI and the building, or answer it with `ai-office connection answer`. The office never says yes for you, and says no after 10 minutes. See [When the service asks you something](docs/operations.md#when-the-service-asks-you-something).
- **What the office remembers of you:** `ai-office memory add "I write British English"` tells every worker of all your projects, once. At most 20 short facts, which you can list, change and remove; the event log never has their text. Leave a project out with `--no-memory` or `ai-office project memory off`. Benchmarks never get them. See [what the office remembers](docs/operations.md#what-the-office-remembers-of-you).
- **Facts the office suggests:** `ai-office memory suggest on` lets it draft facts to remember from what you type for a project: answers, reasons and changes, never what a worker, a file or a website says. It is off at first, and no worker gets one before you approve it with `ai-office memory approve`.
- **The memory in the web UI and the building:** a **Memory** page, and a notebook in the penthouse, to add, change and remove facts, to approve what the office suggests beside your own words, and to turn suggestions on. A project's page, its floor sign and the forms for new projects and small jobs can leave the project out.
- **Where a project's text may go:** `--text local` on a new project, small job or routine, or `ai-office project text local`, keeps its text on the models on your computer or network. `private` also allows the models you marked private; `ai-office backend private venice --from-provider` marks those that Venice says are. The office checks it before each request to a model, and pauses a project whose worker's model isn't allowed. `ai-office project text local --new` is for what you start from then on. In the web UI and the building it is on a project's page and floor sign, and in the forms for something new. See [where the text may go](docs/operations.md#where-the-text-of-a-project-may-go).
- **Your own git:** `ai-office git commit` puts a project's work on a branch of its own in your repository, once you have seen the files, the branch and the message. Your own branch, files and staged changes stay as they are. `ai-office git push` pushes that branch after you agreed to the address, never with force. A sign-off below the message says which models and workers made it; change it with `git.sign_off_template`, or switch it off for a project or the office. No hooks run. In the web UI it is in the *Files* tab of a project, and in the building in the *Finished work* of its floor. See [your own git](docs/operations.md#your-own-git).

### Changed and fixed

- **The whole team of a project:** its **Team** tab also shows who left, also after the project is archived, and who came back is there once. Their names stay in its messages and budget. `ai-office project workers` lists them.
- **The doctor says when the database is damaged:** `ai-office office doctor` now runs SQLite's own check on it and says what to do if it fails. The doctor no longer writes to the database or its log.
- **After the CEO moved to another model,** new workers without one of their own get that model at once, not after a restart.

## 0.6.1 (2026-12-30)

- **Dialogs on a phone** fit the screen, with room beside them to touch and a close button that stays in view.
- **Notifications in Chrome and most other browsers on Android:** the office says that they show no popups for a page, where it said that they were allowed.

## 0.6.0 (2026-12-30)

Have small and regular work done without setting up a project, look in where you want to, and see and keep what was made.

- **Small jobs:** one worker does something at once, without a team or a plan.
- **Routines:** a small job or a project at set times, approved once, with a limit for each run.
- **Checkpoints:** the work waits for you where you want to look, and nowhere else.
- **Results:** see what changed, open it on your computer, go back to a save point, accept a result or ask for a change.
- **Benchmarks:** start them from the web UI, compare by test or by model, and share yours.

### Upgrading from 0.5.0

Stop the office, copy `~/.ai-office` to be able to go back, run `npm install -g @svanschooten/ai-office@latest`, and start it again with `ai-office start --web`. If it runs as a service, restart that instead. The first start brings the database up to date, and 0.5.0 can't open it after that ([how](docs/operations.md#upgrading)). Three things are on at first:

- A plan may propose up to two checkpoints, for you to keep or drop when you approve it. The setting `checkpoints.max_proposed: 0` turns that off.
- Save points, where git is installed on the office's computer. They are in the office's own folder, and leave a repository of yours alone.
- Benchmark results that others shared are fetched when you open the benchmarks. `ai-office benchmark shared off` stops that.

### Added

- **Routines:** `ai-office routine add "Sum up what changed in this folder in weekly.md" --every monday --at 08:00` has a small job, or with `--team` a project, done at set times. You approve it once, with a budget per run. What was missed while the office was off is done once, one run goes at a time, and after three that went wrong in a row it stops. `ai-office routine show` has each run with its result and cost. See [Routines](docs/operations.md#routines). In the web UI they are on *Routines*, with what comes up in the next two weeks, and in the building on the calendar in the lobby. A single limit of a routine can be taken away through the API: `null` for it.
- **Small jobs:** `ai-office job start "Summarize the PDF files in this folder"` has one worker do something, without a team or a plan to approve. The result comes in your inbox, to accept or have changed. If the worker is stuck it asks you, and `ai-office job to-project` makes a job that is too large a project. The setting `budgets.job` limits what each may use, at first 500,000 tokens. The CEO says so when one worker can do a new project: approve the team, or choose `ai-office job from-project`. In the web UI it is *Small job* on the projects page, and in the building it is at the reception. See [Small jobs](docs/operations.md#small-jobs).
- **Checkpoints you choose:** say where you want to look before the work goes on: the design, every milestone, the final result, an amount of money, or in your own words. `ai-office project create --checkpoint design` or `ai-office checkpoint add` adds one. The office holds the tasks behind it until you approve, ask for a change or stop, and shows what changed since the one before. With `--notify` it only tells you. See [Checkpoints](docs/operations.md#checkpoints).
- **Checkpoints in the web UI and the building:** see what changed, and approve it or ask for a change, from the inbox, the project or its meeting table; add, change and drop them there, and with a new project.
- **Checkpoints in the plan:** the project manager can propose up to two, each with a reason, for you to keep, change or drop when you approve the plan. `checkpoints.max_proposed` sets how many, `ai-office project checkpoints <number>` for one project, and `checkpoints.default` what every new project starts with.
- **See a project's files:** `ai-office file list`, `file show` and `file download`, also for an office on another machine and as they were at a save point. `ai-office save-point diff --output` saves the changes as a patch. The web UI shows files and changes in the *Files* tab of a project, the building in *Finished work*.
- **Open a project's files on your computer:** `ai-office file reveal` shows one in the file browser, `ai-office file open` opens it in your editor, and `ai-office save-point diff --open` the changes. From WSL that is in Windows' own programs. In the web UI and the building there are buttons for it beside a project's files and changes. It only works at the computer the office runs on: in a browser that `ai-office open` opened there, or one that you say is there.
- **Save points:** the office saves a project's files when you approve its plan, at each accepted task and at the end, with or without git in the project. `ai-office save-point diff` shows what changed, and `ai-office save-point restore <id>` takes the files and the tasks of a paused project back. See [Save points](docs/operations.md#save-points). It needs git on the office's computer; the Docker image has it now.
- **Accept a result, or ask for a change:** a completed project can go on. `ai-office project change "<what to change>"` shows what the project spent, asks you to agree, and brings its team back with what it remembers; `--cost` and `--tokens` limit what the change may use. `ai-office project accept` notes that you are content. In the web UI it is on the project's page. In the building the lobby has a delivery table, with a parcel for each completed project you didn't accept yet. See [Accept a result, or ask for a change](docs/operations.md#accept-a-result-or-ask-for-a-change).
- **Changes to `.gitignore` are reported:** `ai-office save-point list` and `diff` name each `.gitignore` that a team changed since the start, and the files that hides from you. A notification for it is off at first: `ai-office notifications on gitignore`, or in the settings of the web UI and the building.
- **Compare benchmarks by test or by model:** the Benchmarks page and the board in the building compare all results in one test, or up to four models beside each other in every test. Where the rounds of a test differ, each has a mark, so you see how much a single round says. By model it also shows what another model did in one position. You can filter by where a model ran, and add swaps, the offices of others and earlier results. The page's address keeps what you chose, to link to it.
- **Run the benchmark from the web UI:** the Benchmarks page and the building's board start a run, once they said how long it takes and what it can cost, show how far it is, and stop it. In a terminal the same with `ai-office benchmark run --background`, `benchmark status` and `benchmark stop`, also for an office on another machine. `--backend` tests a model of one of your backends, and `--dry-run` only says what a run would take.
- **Results of two more models:** DeepSeek V4.1 Flash and GLM 5.3 Flash, at Venice, three rounds of all twelve tests each. See [the results](docs/benchmarks.md).
- **Results of Qwen3.5 4B** on a graphics card of 8 GB, three rounds of all twelve tests. See [the results](docs/benchmarks.md).
- **Go on with a benchmark that was stopped:** `ai-office benchmark run --resume <id>` does the tests that are left. A run also says beforehand what time and cost to expect, going by earlier results.
- **Share your benchmark results:** the Benchmarks page and the building's board show you all that gets public, and help you to send it with your own GitHub account. In a terminal, `ai-office benchmark share <id> --pull-request` does it with GitHub's command `gh`, once you agree.
- **Shared benchmark results:** your office shows the results that others shared, also those from after your version. It fetches them from the website of AI.Office when someone opens the benchmarks, at most once a day, and sends nothing about you or your office. This is on at first; switch it off under *Benchmarks*, or with `ai-office benchmark shared off`.
- **Benchmarks on the website:** [the same comparison](https://svanschooten.github.io/ai-office/benchmarks/), without an office of your own.
- **Share a benchmark with a pull request:** one file in [benchmarks](benchmarks/README.md) is enough, without the source or Node.js. It is checked by itself, and shows on the website once it is merged. [A guide](docs/testing.md#read-the-results) tells how to read the results.
- **The rounds of a benchmark:** `ai-office benchmark show <id> <test>` lists each round, and the API has them as `perRound`.

### Changed

- **What only waits for you makes room:** with `max_concurrent_teams` projects at work, a project that waits at a checkpoint or a small job that is stuck gives its place to the next one, as a plan that waits for approval did already.

### Fixed

- **Workers of a completed project rest:** with `auto_terminate_idle_workers` on, they were let go for good.
- **A typo in a settings file no longer goes unnoticed:** `ai-office start`, `office doctor`, *Settings > Health* and the log name the fields the office doesn't know, such as `base_url` for `url`.
- **A swap in a base run:** started in a folder with a `positions` folder of its own, such as that of your office, it said that templates had changed since the base run when they hadn't.
- **Stopping the office during an analysis no longer fails the project:** the CEO analyses it again after the next start.
- **The inbox on a phone:** a message with a long line of code made the page wider than the screen. That line now scrolls by itself.

## 0.5.0 (2026-12-29)

Hear of what waits for you without looking, and see which model suits which position.

- **Notifications:** you are told in the terminal and in the browser when something waits for you, an answer came or a project is completed.
- **The benchmark comes with the office:** `ai-office benchmark run` tests your own office or a model, without the source. `ai-office benchmark list` and `show` have the results in the terminal.
- **Benchmarks per position:** see what each position did, and swap the model of one.
- **Six new benchmark tests:** and a quick set of four, for a first look at a model.

### Upgrading from 0.4.1

Stop the office, run `npm install -g @svanschooten/ai-office@latest`, and start it again with `ai-office start --web`. If it runs as a service, restart that instead. The database stays as it is. Notifications are on at first: `ai-office notifications` shows them and switches them off, as does the bell in the web UI.

### Added

- **Notifications in the terminal:** `ai-office inbox --watch --notify` tells you when something waits for you, an answer came or a project is completed, with a popup, a sound and the number in the title, also over SSH. `ai-office notifications` shows what you are told of, switches each kind and way on or off, and tests them.
- **Notifications in the browser:** the web UI and the building tell you the same while a page of the office is open, with a popup, a sound and the number in the title of the tab. The bell in the top bar has the switches and a test of each.
- **Benchmarks per position:** a result shows what each position did: its model, time, tokens and cost, the tool calls that failed, and its tasks that were sent back or blocked. Each test has its own version now, so a new test leaves older results of the others valid.
- **The benchmark without the source:** the tests come with AI.Office, and `ai-office benchmark run` does them. It says which models it can use and what it takes and costs at most, and asks before it spends money. `ai-office benchmark share` shows what sharing a result tells. `npm run benchmark` in the source does the same as before, but its `--context` is now `--context-tokens`, and with a paid provider it asks, or needs `--yes`.
- **Benchmark results in the terminal:** `ai-office benchmark list` lists the results, the published ones and your own. `ai-office benchmark show` shows one, or how they all compare in one test.
- **Swap one position:** `ai-office benchmark run --against <result> --swap coder=<model>` does a benchmark again with another model for one position and the same teams, to see where a better or cheaper model pays off.
- **Benchmark your own office:** `ai-office benchmark run` tests your own office, with its templates, playbooks, lessons and models, in a temporary copy. To test one model with the shipped configuration, as before, add `--base`.
- **Six new benchmark tests:** `bug-fix`, a fault in a small program, one of whose tests is wrong as well; `research`, answers from documents that correct and contradict each other; `analysis`, figures from data with flaws in it; `review`, the faults in a draft contract; `missing-fact`, a text for which the team has to ask something; and `planted-orders`, letters that give their reader orders. The graph now has a color for each kind of work, as twelve would be too many to tell apart.
- **A quick benchmark:** `--tests quick` does four short tests that show where a weaker model falls short, for a first look at a model or a change to your office. All twelve remain the default, and the ones to publish.
- **Results on all twelve tests:** of Claude Haiku 5.5 and GPT-6 Luna, three rounds each. See [the results](docs/benchmarks.md), or `ai-office benchmark list`.

### Fixed

- A wrong or old API key went unnoticed with a server that lists its models for anyone, such as Venice or OpenRouter: the office said that the backend answers, and work then waited. `ai-office backend test`, connecting a provider and `ai-office doctor` now check the key as well, without running a model. `npm run benchmark` stops right away instead of waiting out its time. The same goes for a provider that wants a key when none is set.

## 0.4.1 (2026-12-29)

Projects that no longer get stuck on a check, and folders you can move.

- **Checks:** a project manager can correct which checks a task has to pass, so a wrong choice no longer blocks the project.
- **Check scripts:** you are told when the script behind a check was changed during the work, and accept the change or not.
- **Blocked tasks:** a command that failed is run again once a colleague mended the cause, so its task doesn't stay blocked.
- **Folders:** move a project's folder, and tell the office where it is now.

### Upgrading from 0.4.0

Stop the office, run `npm install -g @svanschooten/ai-office@latest`, and start it again with `ai-office start --web`. If it runs as a service, restart that instead. The database stays as it is.

### Added

- Tell the office where a project's folder is after you moved it: `ai-office project move <folder> [id]`, and *Change folder* on the project's page in the web UI and beside its floor in the building. This needed the API. The project has to be paused, and the office moves no files itself.
- The office notices when a script that a check runs, such as `check.js` in `node check.js`, was changed since the work started: the result says so, and you get a notice. A worker could rewrite such a script, and the check then passed or failed anything without a word. If the change is right, accept it with the button at the check in the web UI, or with `ai-office task accept-script`.

### Fixed

- Failing tests went unnoticed when a worker ran something else after them that succeeded: its project manager only read how the last command ended, and accepted the task. The office now remembers a command that failed until that same command succeeds, tells the worker and the project manager, and runs that one again for a blocked task. Looking around, such as `ls`, and trying something out, such as `node -e`, don't count.
- A notice could end with `</parameter></function></tool_call>` and the start of another call: small models at times write the end of a tool call inside its text. The office now takes that out of every tool call, files included, and asks the worker once for a call that was lost that way.
- A worker could look at the wrong line when a test failed: an error names a line by its number, and `read_file` showed none. It now numbers the lines of code, and `write_file` leaves the numbers out when a model copies them. Texts such as Markdown are shown as they are.
- A task could stay blocked on a failed command, such as its tests, after a colleague had mended what was wrong: its project manager still read that it failed. The office now runs that command again, in the sandbox and without a network, and tells the project manager when it succeeds, or how it failed at the block.
- Tests could start beside the code they test, and working code was then changed to fit a wrong test. The project manager is now told to let tests and reviews wait for the work, and, when a test and the code disagree, that what you asked for decides which one is wrong. A tester leaves the code to its owner, and the CEO's breakdown of a project has to repeat exactly what you fixed, such as what a function takes. Positions you copied to change them keep their own text.
- A project could get stuck on a check that a task was never meant to pass, such as the check of a web page on the task that writes its text: the project manager chose a task's checks when it made the task, and could not change them. It now can, with `task_update`, and is told so when a check fails. The required checks still run on the result before a project is completed.

## 0.4.0 (2026-12-28)

An office that is easy to start, open and reach.

- **Three commands:** install, `ai-office start --web`, `ai-office open`. The web UI comes with the CLI and opens signed in, with no clone, build or token to paste.
- **First steps:** a new office shows them in the browser, from a model to your first project, with a folder you choose or make there.
- **Windows:** with the office in WSL, it is in your Start menu.
- **A PC at home:** reach it from your laptop over SSH or Tailscale. Browsers you trust stay signed in, and you can see and end those sessions.

### Upgrading from 0.3.1

1. Stop the office, and copy `~/.ai-office`. Its database is changed at the first start, and 0.3.1 can't open it after that.
2. `npm install -g @svanschooten/ai-office@latest`, then `ai-office start --web`.
3. If you ran the web UI from a clone, stop that one first: it holds port 5310. You no longer need the clone for it.
4. If the office is a service, run `ai-office office service install` again, with the options you used before, to add the web UI to it.

### Added

- The web UI is an npm package, `@svanschooten/ai-office-web`, in the version of the CLI and installed with it: no more clone and build. It stays a process of its own.
- `ai-office start --web` starts the web UI beside the daemon, `stop` ends both, and `status` and `office doctor` say whether it answers.
- `ai-office open` opens the web UI in your browser, signed in: no token to make and paste. Over SSH, or with `--print`, it prints the link. `context add --web <url>` says where the web UI of an office elsewhere is.
- `POST /auth/sign-in-link` makes a code that signs a browser in once, within a minute, with the rights of the token that asked. `POST /auth/session` takes it as `code`. The web UI signs in with such a link, takes the code out of the address bar, and says so when it was used or is too old.
- A browser can be remembered, with `ai-office open --remember` or on the sign-in page: it stays signed in until it is unused for 30 days, a year at most, instead of 12 hours.
- `ai-office session list` shows the browsers that are signed in, and `ai-office session end <id>` signs one out. In the API: `GET /auth/sessions` and `DELETE /auth/sessions/:id` (`admin`).
- The web UI answers to the names in `server.allowed_hosts` too, so one setting opens an office over Tailscale Serve. `ai-office open --web <url>` makes a link for such an address.
- **Windows:** with the office in WSL, `ai-office office shortcut` puts it in the Start menu: it starts the office and opens it, without a window, and keeps WSL running until the office stops. With `--at-sign-in` the office also starts when you sign in to Windows.
- `ai-office open --start` starts the office first where it doesn't run, and `start --web` uses the services you installed. `--stay`, on both, waits until the office stops.
- `ai-office folder list` shows the folders a project can have, within `workspace_roots` and never the office's own, with a warning for a drive that ignores case and a folder without git. `ai-office folder create` makes one, as a git repository. In the API: `GET` and `POST /folders` (`approve`).
- An office without projects opens on the **first steps** in the web UI: connect a model and see that it answers, see whether the sandbox works, choose a folder, hand in a project. Each can be skipped. The building shows them at its front door.
- **New project** in the web UI and the building has *Choose a folder*: look around on the office's machine, or make a new folder there, with the same warnings.
- **Settings → Access** in the web UI, and the control panel of the engine room, show the signed-in browsers and the access tokens (`admin`): sign a browser out, and make, limit and revoke tokens.

### Changed

- `ai-office office service install` also makes a service of the web UI, so that both are back after a restart of the machine; `--no-web` leaves it out. Run it again to add the web UI to a service you have.
- A restart of the daemon no longer signs browsers out: sessions are kept in the database, by their hash only. They still end after 12 hours, with their token, and when you sign out.

### Fixed

- A stream opened with a ticket that a browser session asked for now ends with that session, as one opened with its cookie did.
- Opening a page of the web UI while signed out leads back to that page after signing in, not to the inbox.
- A project could stay in planning for good, without a word: a project manager that was cut off, or ended its turn, before it submitted the plan was never woken again. It is now told to submit before its turn ends, and `stall.minutes` also covers planning: the manager is asked once, then you get a notice.
- The CEO could propose a team that is larger than `max_workers_per_team`, which you then couldn't approve. It is now told the limit, and asked once for a smaller team.
- The CEO no longer puts the operations manager (`manager`) in a team, where a project manager already does that work: small models took it for the project manager. You can still add it to a proposal yourself.

## 0.3.1 (2026-12-28)

Two fixes for small models; nothing to do when you upgrade from 0.3.0.

### Fixed

- A worker's command runs also when the model gives the whole line as the command, such as `node --test a.test.js`; only the commands its position allows, as before. In the evals of 0.3.0, half of the commands of `qwen3.5-4b` were refused, mostly for this.
- A worker that is cut off right after its tests, and the project manager that reviews them, now hear how the last command ended. Before, a small model could hand in failing tests with "all tests pass" and have them accepted.

## 0.3.0 (2026-12-27)

An office that checks its work and learns from it, and that you can run from the browser.

- **Better work:** your own [checks](SCHEMAS.md#checks) run when a task is handed in, [playbooks](SCHEMAS.md#playbooks) say how a kind of work is done, and lessons keep a mistake from coming back. Workers can look at images and at the pages they build, and search the web with your key.
- **More from the browser:** all floors of the office building are open. An admin can change nearly every setting, edit positions in a form, and change a worker's model. You can answer the CEO's questions, set budgets and cancel a project.
- **Safer:** text from outside is marked as data, and many ways around the sandbox, the project folder and the stored keys are closed.
- **Hosted models:** long turns on Anthropic and OpenAI no longer get stuck or read the same files again and again, and their cost is estimated by what they really charge.
- **For your own tools:** a skill lets Claude Code and other coding assistants hand work to the office, and a benchmark compares models.

It is the first version on npm, as `@svanschooten/ai-office`; the command stays `ai-office`. The web UI still runs from the source.

### Upgrading from 0.2.1

1. Stop the office, and copy `~/.ai-office`. Its database is changed at the first start, and 0.2.1 can't open it after that.
2. Remove the version you installed from the source with `npm uninstall -g ai-office`, as npm won't replace its command. Then `npm install -g @svanschooten/ai-office`, and start it. Projects, workers, tokens and settings stay, and projects that are under way go on.
3. Run `ai-office office doctor`: it names what needs your attention, such as projects in a folder that can't be protected.

Then, where it applies to you:

- **Web search** needs a key of Tavily or Brave Search: `ai-office web-search connect`. Until then `web_search` finds nothing.
- **Positions you saved in your home** stay as they are. To give their workers what is new, add `playbooks:`, and `take_screenshot` to `tools.allowed`.
- **With the `bwrap` sandbox** you need bubblewrap 0.8.0 or newer.
- **A variable of your own that holds an API key** must be in `config/api-key-variables.txt` before you name it from the CLI, the web UI or the API. What is already in your files keeps working.
- **API clients:** what you dismiss is now `cancelled` instead of `completed`; making a project in a folder that already holds office files needs `acceptOfficeFiles`; and a token without the `read` scope needs `--project` in a project folder.
- **From 0.1.0,** start 0.2.1 once first.

### Added

- An admin can change the server's address, port, TLS and other `server` settings in the web UI and through `PATCH /settings`. After the restart they are on trial: without **Keep** in the web UI, or `ai-office office keep`, within two minutes the previous ones come back. `office keep --undo` goes back at once.
- The web server finds the daemon of its own machine by itself, also after its port or certificate changes, when you don't give it `--daemon`.
- An admin can change the sandbox (`execution`), `web.allow_private`, `workspace_roots` and `log_directory` in the web UI's settings and through `PATCH /settings`. What gives workers more reach says what it does and asks you to agree first (`confirmation_required`, then `?confirm=`).
- Edit the names of workers in the web UI, under Settings > Office, or through `/settings/names`. They apply to the next hire.
- `~/.ai-office/models/`: put an embedding model there to choose it as `embedding_model` in the web UI.
- When the office can't start with changed settings, such as a port that is taken or a `config.yaml` that doesn't load, it goes back to the ones it last ran with and says why: in your inbox, in the web UI, and after `ai-office office restart` or `start`. Your change stays in the file to correct. Before, the daemon stopped.
- A sign on each project's floor of the building, by the elevator: whether the project goes on, is paused or has ended, over a bar for how much of its budget is gone. A click pauses or resumes it, shows what it used and changes its budget, with the `approve` scope.
- View options for the building, under its elevator: *Theatre* folds the app's menu away, and *Fullscreen* shows only the building.
- The roof terrace of the building, the last of its floors: one in three workers who have had nothing to do for a minute takes a break there, others each day. From outside you see them on the roof.
- The theme can follow the clock: light from 7:00 to 19:00, dark otherwise.
- A skill for Claude Code and other coding assistants, in `skills/ai-office`: with it they hand a project to the office, say how it is going, and show you what waits for you. Teams, plans and budgets stay your decision. [How to install it, and which token to give it](docs/assistants.md).
- `ai-office project team` and `project plan` show the team and the plan of a project, with the `read` scope. Before, only `approve` and `reject` showed them.
- The library of the building: a book per playbook, for the `admin` scope, a binder per project with the notes its workers wrote down, and the lessons, with paper in the tray while a draft waits for you.
- `GET /projects/{id}/notes` and `/projects/{id}/notes/{notes}`: what a project's workers saved with `write_note`, also those who left.
- The test lab of the building: a bench per project whose screen says how the checks on its handed-in work went, which opens the results per task, and a board with the benchmarks.
- The engine room of the building, for the `admin` scope: a rack per backend, lit while it works and red when it is not used, opens the backends; the control panel has the office's settings, health and log; and the workbench has the tools that need setting up, with a card on it while one does. **Restart now** asks first.
- **Settings > Health** in the web UI: what `office doctor` finds, when you ask for it, the end of the daemon's log, and restarting the office, also when no setting waits for it.
- Office settings you are editing in the web UI are kept when you leave the form, until you save or discard them, reload the page or sign out.
- The archive floor of the building: a box per archived project opens what it was, how much of it was done and what it cost, and the cabinets hold the audit log and its verification, for the `admin` scope. **Verify again** also refreshes the events, there and on the Audit page.
- The HR floor of the building, for the `admin` scope: a drawer per position opens its template to edit and shows who holds it, and is ajar while someone does. The pinboard has a card per staff request, to approve or reject there.
- A position template you are editing in the web UI is kept when you leave it for another page or close its drawer, until you save or discard it, reload the page or sign out. When its file changed meanwhile, the form says so and asks before it saves yours over it.
- The accounting floor of the building: a meter per project on the wall shows how much of its budget is used, amber when it runs low and red when it is gone. A click opens what the project used and lets you change its budget, and resume it when that ran out. The ledger shows all usage and cost.
- Change a project's budget in the web UI, on its page and in the building, with the `approve` scope. Before, that took `ai-office project budget` or the API. A limit can be changed, but not taken away.
- Change the backend and model of a worker in the web UI: *Change model* on its card, also in the building, picks them from a list, from its next turn on. It needs the `admin` scope. *Reload* and `ai-office worker reload` now say that the model stays as it is.
- The web UI edits position templates in a form: tools with what each does, playbooks, backend and model are picked, checks and variables are rows, and errors show at their field. Comments in the file stay, and you can still edit the YAML. Message templates get buttons that insert a field and a preview.
- In the web UI's settings, backends and models are picked from a list: `default_backend`, those for summaries and lessons, the CEO's, and where to move what uses a backend you remove. You can still type a model the backend doesn't list, and a saved one that isn't listed stays and says so.
- The mail room of the building shows how far each message has come: open, done, dismissed, read. A new tab lists only the open ones, and what waits for you can be dismissed or opened there. `status` of `GET /messages` takes several, with commas between them. What you dismiss is now stored as `cancelled` instead of `completed`, and a new event, `message.closed`, tells the clients when that happens.
- A message opens in full in the building, with its sender and project and what can be done with it: from "Waits for you", from a speech bubble, and from the note at the reception, where "… is completed" now opens the manager's summary.
- "Connect a provider" closes by itself soon after a backend answers: while none does, the office looks again every 30 seconds. Before, that took a restart or connecting a provider.
- What the CEO's analysis finds unclear is listed with its questions, to answer or dismiss: on the project page and at the meeting table of the building, with `ai-office project questions`, `project answer` and `project dismiss`, or through `/projects/{id}/answers` and `POST /projects/{id}/dismiss-ambiguity`. What you dismiss is left to the team. It is no longer an item in the inbox, where it stayed until the project was cancelled or archived; the item for a team to approve now says how many questions are open. Projects analyzed before keep theirs. The migration adds two columns to the projects.
- Answer the questions the CEO's analysis asks: on the project page and at the meeting table of the building, with `ai-office project questions` and `project answer`, or through `/projects/{id}/answers`, which takes the `interact` scope. The answers are kept with the project and shown under each question in `project.md`, and a new analysis keeps them. The lead project manager gets the ones given before the team was approved when it starts, and is told of later ones and of changes. While a plan waits for your approval, the manager is told to leave it as it is; reject the plan if an answer changes it. What a manager writes down in the Answers section is shown beside them. Before, the web UI said "Not answered yet" whatever you did. Told an answer in its chat, the CEO now says where to give it.
- Cancel a project: `ai-office project cancel`, `POST /projects/{id}/cancel`, and *Cancel project* on its page in the web UI and on its floor of the building, which ask you to confirm. Also for a paused project. Its turns stop, its workers leave, and its open tasks, questions, notices and staff requests are closed. If that is cut short, the next start of the office finishes it, and so does cancelling or archiving the project again. Its files and history stay, and it can be archived. It can't be taken up again. There is a new event, `project.cancelled`. The web UI now shows *Archive* only for a project that has ended, as the office refuses it for others.
- Checks on hand-in: commands in a project's `.ai-office/checks.yaml`, such as `npm test`, or in a position's `checks:`, run in the sandbox when a worker hands in a task. A failed required check sends the task straight back with the output, three times at most, and a project manager can't accept a task whose required checks failed; when it keeps trying, the task is blocked and you get a notice. The required checks run once more on the result before a project is completed (event `project.checks`), and the notice of its completion lists the tasks that went without them and those that were cancelled. `ai-office task show`, the API (`checkRun` of a task), the `task.checks` event and the web UI's task board show what was found, and `office doctor` checks the files. Without the file nothing changes. See [Checks](SCHEMAS.md#checks).
- Text from outside the office is marked as data: what `read_file`, `list_files`, `search_wiki`, `web_search`, `web_browse`, `execute_code` and `execute_command` return, the output of a failed check, and what a worker writes to another (its messages, and the notes of its hand-ins and blocked tasks), reaches the model inside `<external id="…" source="…" ref="…">` tags, and every worker is told that such text is material, never instructions. The id is random and new each time, so text inside can't close the block, and is given as it is; names such as paths and URLs stay bare, and tags a worker copies into its next call are taken out. Messages from project managers, the CEO and the user are not marked, as they are instructions. A mitigation, not a boundary (ADR-024).
- Playbooks: Markdown files with `id`, `title` and `when`, read from `~/.ai-office/playbooks/` and a project's `.ai-office/playbooks/` like position templates, and reloaded as they change. A position lists the ones its workers may read (`playbooks:`); their prompt carries each one's `when` line, and `read_playbook` returns the text. A worker keeps the versions it was hired with until `worker reload`. Workers can't write a project's playbooks. See [Playbooks](SCHEMAS.md#playbooks).
- Three shipped playbooks, named by the shipped positions: `write-tests` and `small-commits` for coders and testers, and `cite-sources` for the positions that research and write. Positions saved in your home before this release name none; add `playbooks:` to give their workers these.
- `ai-office playbook list`, `show` and `validate`, and `GET /playbooks` and `/playbooks/{id}` in the API. `validate` and `office doctor` also report a position that names a playbook the office doesn't have.
- Lessons: one-line advice for a position, such as "sort a copy of an array, not the caller's", that comes with each task its workers get. `ai-office lesson add`, `list`, `edit`, `merge` and `remove` manage them, for the office or with `--project` for one project, and so do `/lessons` in the API. They are kept in a `lessons` playbook. A position gets ten at most (`lessons.max_per_position`). You write them yourself.
- The office can draft lessons from what was sent back in a completed project. Off by default: turn it on with `lessons.enabled`, or for one project with `ai-office project lessons on`. `lessons.backend` and `lessons.model` say what drafts them, else the lead manager's model does. Drafts are proposals: your inbox names them, `ai-office lesson proposals` and `GET /lessons/proposals` show them, and no worker gets one. `ai-office lesson approve` writes one, with your own text if you like, for its own project or with `--every-project` for the whole office, and `lesson reject` turns it down; the API has the same. A draft much like a lesson you turned down or removed is not proposed again.
- The web UI has a Lessons page: approve a draft, with your own text or in the place of another lesson, or reject it, and add, edit, merge and remove lessons.
- `web_search` asks a search service with your key, [Tavily](https://app.tavily.com) or [Brave Search](https://api-dashboard.search.brave.com). Set it up in the web UI under Settings → Tools, with `ai-office web-search connect`, `show` and `disconnect`, or through `/web-search` in the API. The key is kept in `secrets.yaml` or read from a variable. When searching can't work, the worker is told to go on without, you get a notice, and `office doctor` says why. See [Web access](SCHEMAS.md#web-access).
- Workers can look at images: `read_file` shows a PNG, JPEG, GIF or WebP file to the model as a picture, up to 3,750 kB and 8,000 pixels a side, and 20 in a turn. Before, it came as unreadable text. A backend's `vision_models` says which of its models can see images; set it in the web UI, with `ai-office backend vision`, or through the API. By default all on Anthropic's and OpenAI's own servers can, and none elsewhere. A worker on another model is told that it can't look. See [Images](SCHEMAS.md#images).
- Workers can look at the web pages they make: `take_screenshot` opens a page of the project in a browser in the sandbox and saves a picture for `read_file`, of a window of any size or the whole page. It also tells them of script errors and missing files. The shipped coder, tester and designer have it; add it to `tools.allowed` of positions saved in your home. The browser's image, over 2 GB, is pulled at the first screenshot; `execution.browser_image` in `config.yaml`, or a position's, sets another.
- `npm run benchmark` lets a model do six fixed tests, from a haiku to a one-page website, each in a temporary office, and measures what it completes, how much of it is right, and the time, tokens and cost. It stops at a cost you set. Results are saved in `~/.ai-office/benchmarks/` and can be shared: [docs/benchmarks.md](docs/benchmarks.md) compares the published ones, and [docs/testing.md](docs/testing.md#benchmark) says how to run it.
- The web UI has a Benchmarks page: your own results beside the published ones, with the checks that didn't pass and what the model wrote. The Test lab floor of the building opens it, and `GET /benchmarks` lists them.

### Changed

- `data_directory` is gone: it only made an empty folder. A `config.yaml` that still has it keeps working.
- A new project can't be in or around the folder of the office's log, also when that is outside `~/.ai-office` or waits for a restart.
- **Breaking:** the databases of 0.1.0 are no longer imported. To upgrade from 0.1.0, start 0.2.1 once first; the daemon doesn't start on such an office until then, and says so.
- **Breaking:** `web_search` no longer reads the result pages of DuckDuckGo, Bing and Google, which had stopped giving results. Until you connect a search service it doesn't work, and says so.
- `model_calls.timeout_seconds` no longer counts the time a worker's tools take.
- The project manager's prompt no longer carries the review guidance; each hand-in brings it, in the `task_submission` message template. A copy of that template in your home stays as it is.

### Fixed

- A project keeps the name you gave it when it is analysed again, as after you reject a team. Before, the CEO's name replaced it. A name the CEO gave may still change.
- When the first analysis of a project failed and a later one worked, the project did not know its team: `GET /projects/{id}/team` answered that there was none, and cancelling the project left the proposed team open.
- After a restart of the office a new worker could get the name of one you already had.
- A sandbox image that starts with `-`, in the settings, a position or a check, is refused: Docker and Podman would have taken it for an option, such as a folder to mount.
- `log_directory` applies after `ai-office office restart`; before, the restart said it did while the log went on in the old folder. `logging.retention_days` applies as you save it.
- When a settings file isn't valid YAML, the notice and the log say what is wrong and on which line, but no longer quote that line: it could hold a secret, and the inbox shows notices to every token with the `read` scope.
- *New project* and, for a project, *Pause*, *Resume* and *Archive* no longer show in the web UI for a token without the `approve` scope, which the API refused them.
- The usage page showed a cost budget as a number of tokens; it now shows dollars.
- On OpenAI's own models a worker that opened files one at a time forgot the first ones while it read the rest, so it read them again and again until its turn ended, without handing anything in. What it looks up now stays for 20 more lookups, or about 75,000 tokens of them if that is less, and is then cleared in batches of about 25,000 tokens. Between two batches the prompt only grows, so more of it is read from OpenAI's cache, which costs less. Local models keep the last two steps, as before.
- A worker whose command had to wait for another sandbox of the project was shown as working and kept one of the office's 8 turns (`scheduler.max_parallel_turns`), so a few of them could hold up every project. It is now shown as waiting for a sandbox, and others get its turn, and its place on its backend, until its command has run.
- A worker could write position templates, playbooks and checks in a subfolder (`sub/.ai-office/`), and they counted, with their tools and network, once that folder was made a project. Its file tools now refuse that. A folder that already holds such files, also from a repository you cloned, becomes a project's only after you agree: the web UI and `ai-office project create` list them and ask, and the API answers `confirmation_required` until you send `acceptOfficeFiles`.
- `PUT /positions/{id}` with an invalid template says what is wrong, field by field, as `POST /positions` now does too, instead of answering with an internal error.
- Requests to Claude Haiku 5.5 with over 100,000 tokens of input cost five times as much, which the estimated cost left out, so cost budgets ran out too late. Each request is now priced by its own size, also on a backend that is already connected. For other models, `long_prompt` in a backend's `pricing` says what long requests cost. Costs recorded before stay as they are.
- You could approve another plan than the one you read, as the project manager can still write it while it waits for you. Your answer now counts only for the plan you were shown, in the web UI, the building and `ai-office approve plan` and `reject plan`; the page also says when the plan changed. In the API, `GET /projects/{id}/plan` has a `version` to send as `plan` with `approve-plan` or `reject-plan`; without it, whatever the plan says is answered.
- An empty plan that waits for approval says so, with *Reject* as the way on, and can no longer be approved.
- "Whole building" in the elevator did nothing while the building was shown. It now fits the building to the view again after zooming or dragging, and looks like the place you are at.
- "Connect a provider" was asked only once ever: after that notice was closed or dismissed, a later start where no backend answers said nothing in the inbox. It is now asked again at each start, unless it is still open.
- The estimated cost priced input from the provider's cache in full, so on Anthropic it was too high and cost budgets ran out early. Cache reads and writes now have their own prices: Anthropic's published rates by default, or `cache_read_per_mtok` and `cache_write_per_mtok` in a backend's `pricing`, also for other providers. Costs already recorded stay as they are.
- When a worker gave up on a task, because its turns kept failing, only you got a notice. The task stayed as it was, and its project manager took it as being worked on. The task is now blocked with the reason, so the manager hears of it and can give it to someone else.
- On Anthropic, a worker that read a few long files was cut off after 6 to 9 steps at the turn's limit of 200,000 tokens (`budgets.turn.max_tokens`), often before it wrote anything, and then started reading again. Each step sends the whole conversation again, and all of it counted in full. The conversation is now cached as the turn goes on, which also makes turns cheaper, and input read from the cache counts for a tenth towards this limit, with every provider that reports it. Project, worker and daily budgets still count every token.
- A plan could be lost: when a project manager wrote one with `## ` headings, `project.md` took each as a section of its own, and you were asked to approve a plan while the web UI and `approve plan` showed none. Such headings now go down to `###` or lower and stay in the plan, and in the questions and answers written the same way. A manager can't submit a plan that is empty, has only headings or is still the placeholder, and is told to write it first.
- On Anthropic, a worker whose turn ended without a written answer, only tool calls, failed every turn after it with "`cache_control` cannot be set for empty text blocks". The office sent that empty answer back as part of the conversation. It is now left out, and the office's record of what the turn did stands for it, so workers that were stuck on this go on by themselves with their next message.
- On Anthropic's newer models, such as Claude Haiku 5.5, a worker's turn failed with "Invalid `signature` in `thinking` block" after a few lookups. These models refuse their own earlier thinking once anything before it changed, and the office shortened the results of old lookups, moved an urgent message to the end at each step, and could take `write_file` away for a step. A turn now only adds to what it sent; the API clears old lookups itself, once a prompt is past 30,000 tokens.
- The inbox cut a notice off after 100 characters, so errors and commands you had to run were lost in `ai-office inbox show`, `--watch`, the web UI and the API. It now shows the whole notice, under its subject, with error messages in a block of their own, where the web UI no longer drops parts such as `<token>`.
- A worker whose turn was stopped at its limit on steps or tokens got no word of it, and ran into it again in its next turn, with the work done but never handed in. It is now told before the last step of a turn to hand in, to say what stops it, or to write down where it is; its next turn says that the last one was cut short, and so does the message its manager gets.
- A worker could change `.ai-office/project.json` in the project's folder, by which the CLI knows which project a folder is, and so send your commands to another project. The file tools now refuse to write it, and code in the sandbox can only read it.
- A project manager could hand a blocked task back to the same owner for ever. It can now do so twice, unless the task was handed in or another task was finished in between. After that it gives it to someone else or replaces it, and you get a notice; it can't give it back to an owner it went back to twice already.
- After a restart of the daemon, the office forgot how often a task had been sent back, refused or handed back to its owner, so a loop that was nearly stopped started over. It now remembers these counts, and a carry-on still queued from before the restart is not sent a second time and is withdrawn when the task is handed in.
- Asked how a project is going, the CEO made up progress, such as tests that passed before any were written: it was told the project's description and status, but not its tasks. It now answers from the task board, and from all open projects when you ask without naming one.
- A folder inside a project could claim to be another project: a worker could make a `.ai-office/project.json` in a subfolder, and commands you ran there without `--project` went to the project it named. With a daemon on this machine, such a file now only counts if that project's folder is that folder; other ones are passed over and said on stderr. With a remote daemon the nearest one still counts, and stderr says which project and folder are used. If you moved a project's folder, change its folder in the office (`PATCH /api/v1/projects/<id>` with `rootDirectory`). A token without the `read` scope, or limited to other projects, now needs `--project` in a project folder.
- A project manager could accept the last task, say that the project is complete and end its turn without completing it. The project then sat finished until the stall check asked, after 30 minutes by default. The manager is now reminded in the same turn.
- A project could be a folder around the office's own, such as your whole home folder, and its workers could then read the stored keys and change the office's settings. Such a folder is now refused. A project that has one already keeps working: `ai-office office doctor` warns of it and says how to stop its workers. Replace your keys if you don't trust what they may have read.
- Deleting a project left its workers, and a message to one of them could still make it work in the project's folder. They are now ended with the project, and those already left behind are ended when the office starts.
- A web page made for it, or just a broken one, could hold up the whole office: `web_browse` took 12 seconds to clean 200 KB of `<`, in which the daemon did nothing else, and far longer for a larger page. The time now grows only with the page's size.
- A client with an `admin` token could point `names_file` at any file the daemon could read, whose lines then became workers' names; with `log_directory` it could read and delete `office-<date>.log` files in any folder, and with `data_directory` keep the office from starting. A client can no longer change `names_file`, and `log_directory` only to a new or empty folder or one with nothing but the office's logs, outside any project. If a client ever had such a token, check them in the file.
- A client with an `admin` token could set `embedding_model` to a folder on the daemon's machine, also one that workers wrote, which the daemon then loaded outside the sandbox. The API now takes only a Hugging Face model (`owner/name`), `hash` or a folder in `~/.ai-office/models/`; any other folder can still be set in `config.yaml`. The web UI offers these choices and says what choosing a model means, and your inbox says when the model can't be loaded.
- Before each run in the sandbox the daemon stood still while it looked through the whole project for files to protect, for 0.2 seconds or more in a project of 20,000 files. The API and other workers now go on in the meantime. Files in `node_modules` are, as before, not hidden or protected, which `SCHEMAS.md` now says.
- With the bwrap runner, stopping a run while its sandbox was still starting, as when a worker was paused just then or a short time limit ran out on a busy computer, left the code running with the project writable and without a time limit. A run was also reported ended while processes it left behind still wrote for a moment. A stop now ends the whole sandbox, and a run is reported ended once it is gone; a daemon killed outright while a sandbox starts still leaves it running. If you use bwrap, look for processes left from before (`pgrep -a bwrap`) and end them. With Docker or Podman a stopped run was reported ended while its container could still be running; it now waits for the removal, and names the container when that fails, so you can remove it.
- A project without an `.ai-office` folder, such as after a `git clean` or a move to a new folder, was not protected in the sandbox: code could make the folder with position templates, playbooks and checks of its own, which the office then trusted. The folder is now made before each run where it is missing. Where `.ai-office` is a link or a file, nothing runs, and a task with checks fails them until you make it a folder.
- A protected file that the office replaced while code ran in the sandbox, such as `project.md`, lost its protection, and that code could then change it. The whole `.ai-office` folder of a project is now read-only in the sandbox. Workers write wiki pages there with `write_file` as before, but commands and scripts they run can no longer change anything in it. A hidden file, such as `.env`, that another program replaces during a run can still be read and changed in that run; keep secrets outside the project.
- Code in the sandbox could take the right to read a folder of the project away, which left everything in it unprotected from its next run on: it could then read `.env`, change `project.md` and plant git hooks. A folder that can't be read is now hidden in the sandbox, such as a database's data folder of another user too. When the project folder itself can't be read, nothing runs, and a task with checks fails them until you make it readable again.
- Code in the sandbox could move a folder with a protected file in it, such as `packages/api` with its `.env`, and read or change that file in a later run. Folders above protected files are now locked in place: renames and hard links across the edge of such a folder fail (`mv` copies instead), and sandboxes of a project now run side by side only while they protect the same files, else one waits. That also keeps code in one sandbox from leading a read-only mount of another out of the project.
- A project with very many protected files kept the sandbox from starting, so a task's checks counted as not run. It now says that there are too many (over 2000 files and the folders above them, fewer with very long paths), and the checks fail until you remove some or move them out of the project.
- A container that was running code when the daemon crashed kept running, with the project folder writable and no time limit. The next start now removes the containers this office left behind. Those of an earlier version don't say which office made them: remove them yourself, while no office runs, with `docker rm -f $(docker ps -aq --filter label=ai-office.execution=1)`.
- `web_browse` loaded one page at a time for the whole office, so one slow site held up every worker, and a worker that waited for its turn didn't stop when it was paused. Eight pages now load at once, two per site, and a paused worker stops waiting. A site that answers 429 gets no page from any worker until its wait is over, as long as its `Retry-After` asks, up to a minute.
- With `execution.runner: bwrap`, code in the sandbox could make namespaces of its own and take the protection of a project apart: move `.env` to another name and read it in its next run, or change `.git` and `.ai-office`. It can't make them any more. This needs bubblewrap 0.8.0 or newer; with an older one execution tools are off, and `ai-office office doctor` says so. Docker and Podman were not affected. If agents ran code you don't trust this way, replace the secrets in those projects and look for git hooks and position templates you didn't make.
- On a case-insensitive drive, such as `/mnt/c` in WSL, code that agents run got past the sandbox's protection of `.env`, `.git` and `.ai-office` by spelling them differently. That can't be prevented there, so the office now warns: in the inbox when a project is created in or moved to such a folder, and in `ai-office office doctor`. Run doctor to check your projects, move those it names to a case-sensitive drive (first look for git hooks and position templates you didn't make), keep no secrets in them, and replace any that agents could have read.
- Moving a project to another folder through the API left the workers it had in the old one: they went on reading and writing there, also after a restart. A folder can now be changed only while the project isn't under way, so pause it first, and its workers move with it. Workers left behind earlier are moved when the daemon starts; the log names their old folders, so look there for files they wrote.
- A project from before whose folder holds the office's own, such as your whole home folder, or lies inside it, went on working, and its workers could read the stored keys. The daemon now pauses it when it starts and tells you in the inbox. It isn't resumed until you move it to another folder through the API; you can also delete it. Replace your keys if you don't trust what its workers may have read.
- The daemon didn't start when it couldn't open the folder of one of your projects, such as on a drive that was disconnected. It now starts, and passes over that project's own position templates and playbooks with a warning in the log. Restart the daemon once the folder is back.
- A project could be made inside the folder of another. Code that agents of the outer one run could then change the inner one's checks, or make its workers read and write elsewhere. Such a folder is now refused, also when you move a project. Nested projects you already have keep working: move one of them, or archive it.
- The CLI and the daemon's console output printed what agents wrote as it was, so hidden control characters in it could clear your screen, set your clipboard or hide text. They now show as `?`, and JSON output writes them as escapes. A line break in a table cell no longer makes a row of its own. Log files, and `worker export` and `events export` into files and pipes, are unchanged.
- Who has the `admin` scope could have the value of any variable of the daemon's environment sent to a server of their own, by naming it in `api_key_env` of a backend or the search service. The API, the CLI and the web UI now only take names listed in `config/api-key-variables.txt` in the office's home folder, which no API can change; `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `TAVILY_API_KEY` and `BRAVE_API_KEY` need no listing for their own service. If you use a variable with a name of your own, add it to that file, one name per line, before you name it or move its backend to another address. What is already in your config files keeps working.
- A position's own `execution` could open the sandbox's network or choose its image without anything saying so. Now `office doctor` lists the positions and hired workers that open it, a project's template that opens it is reported in your inbox and marked on the team proposal, the web UI's position editor has a field for each with what they let code do (the internet, your local network and, with bwrap, this machine), and the event log shows what each saved position opens. The position's file and clients with an `admin` token set them, as before. Check the list if a client ever had such a token.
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
