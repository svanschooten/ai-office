# Changelog

## Unreleased

### Upgrading from 0.8

- **Going back to 0.8** after you chose how to be told of a kind: first remove the `notifications` part of `~/.ai-office/config/config.yaml`. 0.8 knows only on and off, and refuses a file with a choice in it.

### Changed

- **Every position follows the CEO's model** unless you choose another. The positions that come with the office name no backend or model. Lessons and summaries for which `config.yaml` names none follow the CEO too.
- **A new office has no backend until you connect one.** The first model you connect goes to the CEO.
- **An office you have already keeps what it does.** The upgrade writes `kept_models` to `config.yaml`, and no team moves by itself. When your CEO is on another model, the office asks once whether the shipped positions should follow: `ai-office position follow-ceo`, or **Settings → Templates**.
- `default_backend` in `config.yaml` is no longer used.
- **A position or setting that names only a backend or only a model** is refused, unless the CEO's other half agrees. An office you have already fills it in as before.
- **A local worker's summaries stay local** when the CEO's model is elsewhere, and so do lessons and facts of its project, unless you name a model for them.
- A new `lmstudio` or `ollama` backend made with `backend connect` takes two requests at once and answers of at most 4096 tokens.
- A new office writes its log at `info`, not `debug`.

### Fixed

- **The office's words about sent files** are for the workers only: a project, a small job, an answer and a message now show what you typed, and the names of the files. Workers are told what they were told before.
- **Popups on a phone:** with the office open on Android, a kind on *popup* or *all* now gives a notification, shown through the office's service worker. A tap opens the project. A phone that is also told while the page is closed gets each message once. **Test** says what became of the popup and of the sound.

### Added

- **Your own MCP server is easier to add:** the form has two parts, *Ready-made* and *Your own MCP server*, and the help of `connection add` says the same. It helps with the address, and when a server can't be reached the error says what to look at, such as what `127.0.0.1` is in WSL. The guide has a way for servers without an address, such as those for Godot and Blender ([the guide](docs/guides/connections.md#your-own-mcp-server)).
- **Photos and files with what you type:** `--attach <file>` with a project, a small job, an answer, a message about a project and a change. Workers read them in `.ai-office/attachments/` and can't change them; save points and your git leave them out. The place a photo was taken is taken out, and models look at a copy of a large one that the office makes. `ai-office attachment list` and `delete`. See [the guide](docs/guides/files.md).
- **Photos and files in the web UI and the building:** buttons for the camera, photos and files, drop and paste, and before you send which models get them: for a message, those of whoever it is to. The files you sent show with their project, to open, save and delete.
- **Share a photo or file with the office on Android:** *Share → AI.Office* in another app asks what it is for, and nothing is sent before you choose. An app you installed before gets it once Chrome has updated it ([the guide](docs/guides/files.md#from-androids-share-menu)).
- **Where a model comes from** shows with each position: as the CEO, your own choice, or kept from before.
- **A choice per kind of notification:** all (a popup and a sound), popup, sound or none, each with a Test button, and `ai-office notifications set <kind> <choice>`. This takes the place of the switches for popup, sound and title; the count in the title is always on and counts everything that waits, also of a kind on none. Each kind keeps what it did; one that was on with popup and sound both off is now on none. `notifications test` takes a kind instead of a way, and `notifications on <kind>` gives a popup and a sound, where it gave a popup by default.
- **Show a hidden file again:** `ai-office project hidden` lists what stays hidden from workers because a link named such as `.env` led to it, and `ai-office project unhide` takes a file off after a yes. An admin can do the same on the project in the web UI and the building.
- **Limits with bubblewrap:** programs that workers run with `execution.runner: bwrap` now keep to `memory_mb`, `cpus` and `pids`, where your user's own systemd runs. Elsewhere `ai-office status` says that there are no limits, and [what helps](docs/guides/pc-limits.md#with-bubblewrap).
- **A building that draws less:** the switch “Draw less” beside its view options lowers it from 60 to 15 frames per second and stops movement that is only for show, which leaves more of your computer for a local model. In a hidden tab the building draws nothing.

### Fixed

- **On a Mac,** `ai-office start --web --stay` and `open --stay` work; they ended with an error.
- **Sandboxes of bubblewrap that stayed behind** when the office was killed while they started are ended at its next start, and the program in one no longer runs on. Programs no longer have root's rights when the office itself runs as root.
- **The settings pages on a phone** no longer scroll sideways, and a text with buttons after it keeps its width, with the buttons below it. They no longer say that the office's files are in `~/.ai-office`, which isn't so for every office.
- **An empty folder,** as from a variable that isn't set, is refused. Commands such as `ai-office project move` and `backup folder` took the current folder for it; give `.` for that.
- **A project whose folder is missing** no longer goes on: approving its team or plan and resuming it say that the folder isn't there and how to point to it. No new folder is made.
- **The plan of a restore** also names the playbooks and message templates that differ from now, the workers who would get another version of their position, and how the facts the office remembers of you differ.
- **The web UI's server** answers with an error when it can't read one of its files, such as during an update, and goes on.
- **An empty id or name,** as from a variable that isn't set, gets a plain message.
- **The top bar** no longer says “bootstrap”, the name of the office's own token. Tokens you named yourself still show there.
- **Live updates** need at least version 8.23.2 of `ws`, which fixes two ways to stop a program that uses it. An office you installed since that version came out has it already.

## 0.8.0 (2026-12-31)

An office that looks after the PC it runs on, and that you can reach from your phone.

- **On your phone:** add the web UI to your home screen, and get a notification when the office needs you, also while it is closed.
- **Backups:** each day, checked, without your keys, and restored with one command, also on a new computer.
- **When something stops:** the office waits for a model server that is away, and goes on after sleep, a crash or a power failure.
- **A safer sandbox:** programs of workers can use the internet without reaching your own network, and more of your files stay closed to them. Update if your workers run code that you don't trust.

### Upgrading from 0.7

Stop the office, run `npm install -g @svanschooten/ai-office@latest`, and start it again with `ai-office start --web`. If it runs as a service, restart that instead. The first start copies the database, brings it up to date and makes it smaller; 0.7 can't open it after that ([how](docs/operations.md#upgrading)).

- **`execution.network: egress` is now the internet only.** Programs that workers run no longer reach your router, other computers in the house or this one. If you had it set, the office tells you once in the inbox. To get the old behaviour back, choose *The internet and your own network* in the settings of the office or of a position, or write `network: own_network`, and agree to what it does. For a position file you change yourself, also run `ai-office position allow-network <id>`.
- It needs `nft` (package `nftables`) on Linux, and with bubblewrap also `slirp4netns`. With Podman, rootless Docker or on a Mac it can't be guaranteed yet: programs with `egress` don't run there, and say why, until you choose `none` or `own_network`.

### Added

- **Waiting for a model server:** when a server or the network is away, the agents that use it wait, without using up attempts or blocking tasks. You get one notice per backend, and the work goes on by itself.
- **Resume all at once:** `ai-office project resume --all`, or a button in the web UI and the building, resumes the projects that a stop or crash of the office paused.
- **The inbox says why a project is paused** and what helps; in the web UI and the building it links to the project.
- **Internet without your own network,** for the programs that workers run: they can fetch packages and pages, and whatever a model tries, your home network stays out of reach. See [the guide](docs/guides/network.md).
- **Who looks up names** for programs with the internet only: Quad9, or with `ai-office office quad9 off` this computer's own name server. It is also in the settings of the web UI and the building. See [the difference](docs/guides/network.md#who-looks-up-names).
- **Take back a yes for your own network:** `ai-office position allow-network <id> --withdraw`, or the button at the position in the web UI and the building.
- **The internet only, with the office in a container:** its image now has what that needs.
- **When the PC, WSL or a model stops:** [a new guide](docs/guides/when-things-stop.md) says for each case what the office does and what you do. These were fixed along the way:
  - After a power failure, what the office had saved is still there. Before, the last changes could be lost, and a save point that was cut off could stop the next ones.
  - After the PC slept, the office goes on within a minute, and doesn't take the hours of sleep for a worker or task that stands still, or for a model that was too slow.
  - A model that is unloaded or crashes during an answer is asked again. When none is loaded, its workers are paused with one notice, instead of giving up on their messages.
  - Stopping the office while it starts now stops it in order.
  - A web search or the shared benchmark results no longer hang when the other side never finishes its answer.
- **The web UI on your phone:** add it to your home screen, and turn on **Tell me on this phone** behind the bell to be told while it is closed, of the same things as in the browser. It needs an https address, such as the one of Tailscale Serve. The push service of the browser, such as Google's, passes a notification on and can't read it. `ai-office notifications phone` lists the phones, tests one and removes it, and signing a phone out ends its notifications. See [On your phone](docs/deployment.md#on-your-phone).
- **What credit is left:** `ai-office backend credit` shows per backend what is left at its provider, and when that was read. The web UI and the building show it with the backends, read it again every 5 minutes while you look, and have a button to read it now ([the guide](docs/guides/credit.md)). Venice tells it with the key you gave, and OpenRouter usually does. Anthropic and OpenAI don't tell what is left: there the office says why, what an admin key would tell and could do, and where you see your credit yourself. It never asks for such a key.
- **The threat model:** [one page](docs/threat-model.md) that says per threat what the office promises, what keeps it and which test proves it, and what it does not promise.
- **Backups in the browser:** turn them on, make one and look in one under Settings → Health, and in the building's control panel.
- **Compare benchmark results yourself:** under Benchmarks in the web UI and the building, or with `ai-office benchmark compare`, you see what two models made of the same test, without their names, and say which is better. Works at once for haikus and for websites your office made; for other tests a run now keeps the files each team made. What you say stays in your office.
- **A smaller database:** the first start removes a search index that was hardly ever used. In an office with 13 projects the database went from 570 to 35 MB. The copy from before the upgrade has the old size, until the next upgrade.
- **Backups:** once you choose a folder with `ai-office backup folder`, the office makes a backup each day while it runs, checks it, and keeps the ones you want. Your keys are never in it. Before a new version changes the database, the office makes one copy by itself.
- **Restore a backup:** `ai-office backup restore` puts the office back, also on a new computer. Routines and projects at work are paused after it, and everyone signs in again. Before you say yes it names other addresses of models, the folders of projects and what its settings open. The office of before is set aside, and `--undo` brings it back.
- **Limits for your PC:** `scheduler.max_sandboxes` is how many sandboxes run at once, and `scheduler.min_free_memory_mb` how much memory stays free before another starts. A command that finds no room waits, in order, and starts by itself. `ai-office status`, the web UI and the building say that it waits for room on this PC. Change both under **Settings, Office**; they apply at once. After the upgrade as many run as turns do (`max_parallel_turns`), and 512 MB stays free. See [Keep your PC usable](docs/guides/pc-limits.md).
- **Where a backend's key comes from:** `ai-office backend update <id> --clear-api-key-env` stops taking it from a variable. The office now says so when a variable is still used after you change or remove the stored key, also when that is `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, which it takes by itself.
- **Forget your Google client** under **Settings, Tools** in the web UI and the building, also when no connection is left.
- **A faster install on Linux and WSL2:** the guide says how to leave out a download of 236 MB for NVIDIA cards, which the office doesn't use.
- **The doctor names more:** also projects that failed or ask for your help, and those paused by the rule for their text.

### Fixed

- **One project folder that can't be written in** no longer keeps the whole office from starting, such as one of another user, or after a restore on a new computer.
- **What a link named `.env` leads to stays hidden,** also when the link is gone. The office keeps a list in `.ai-office/hidden.json`; remove an entry there to show the file to workers again. See [the sandbox](SCHEMAS.md#execution-sandbox).
- **Your git hooks and settings:** the sandbox and the file tools now also protect what git takes from elsewhere in a project: the folder that `core.hooksPath` names, `.husky`, included settings, what links in `.git` lead to, and bare repositories. The files beside a linked worker database are protected too. Workers can still run the scripts for your hooks, but no longer change them: do that yourself. In the few cases that can't be protected nothing runs, and the message says what to do. See [the sandbox](SCHEMAS.md#execution-sandbox).
- **File tools check the file they really opened**, also for protected files, on Linux and in WSL. What a link named `.env` leads to in the project stays closed to them, as it is to code in the sandbox.
- **No way past the sandbox to Windows:** with bubblewrap, a program without a network could still open a socket to the host of a virtual machine, such as Windows under WSL. It can't any more.
- **Backends that redirect:** the office now sends requests for a model only to the address you set, and follows no redirect from there. When a server redirects, the backend stops with a message that names the address to set instead.
- **A key or token you change or withdraw counts at once:** also for a worker in the middle of its turn, whose next request takes the new key, and for a key you change in `secrets.yaml` by hand. If the old key is refused after that, nobody is paused for it. Revoking a token or signing a browser out ends its live updates at once, and signing in again ends the earlier sign-in of that browser. After signing in with another Google client, the office withdraws the sign-in it replaced.
- **A worker paused for its backend** goes on by itself, also after what it waits for changed.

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

- **Connections:** workers can use GitHub, GitLab or another service through MCP. `ai-office connection add github --api-key -` adds it with a key of your own, `connection allow` turns on the tools you want, and `connection give` gives them to a project. `--connection` gives one from the start to a small job, a project or a routine, and `--no-web` keeps its workers off the web. Everything is off at first, a tool that changes goes off, and `connection log` shows what workers sent, with the web pages and searches. In the web UI and the building you do the same under **Settings, Tools**, on a project's page and floor sign, and in the forms for new projects, small jobs and routines. A tool that doesn't say it only reads asks first: you see all that it will send, and nothing goes out until you allow that call, on its card in the inbox or with `connection approve`, or refuse it. You can have your answer remembered for the tool, and you can add GitHub with its tools that send. See [Connections](docs/guides/connections.md).
- **Gmail and Google Calendar:** sign in with Google in place of giving a key. `ai-office connection add gmail`, or *Add a connection* in the web UI and the building, walks you through making your own Google client and signing in. It can only read unless you say otherwise. See [Gmail and Google Calendar](docs/guides/connections.md#gmail-and-google-calendar).
- **When a service asks you something:** Google wants you to confirm it yourself before it changes an appointment. That question comes to your inbox, with the call it is about, in the web UI and the building, or answer it with `ai-office connection answer`. The office never says yes for you, and says no after 10 minutes. See [When the service asks you something](docs/guides/connections.md#when-the-service-asks-you-something).
- **What the office remembers of you:** `ai-office memory add "I write British English"` tells every worker of all your projects, once. At most 20 short facts, which you can list, change and remove; the event log never has their text. Leave a project out with `--no-memory` or `ai-office project memory off`. Benchmarks never get them. See [what the office remembers](docs/guides/memory.md).
- **Facts the office suggests:** `ai-office memory suggest on` lets it draft facts to remember from what you type for a project: answers, reasons and changes, never what a worker, a file or a website says. It is off at first, and no worker gets one before you approve it with `ai-office memory approve`.
- **The memory in the web UI and the building:** a **Memory** page, and a notebook in the penthouse, to add, change and remove facts, to approve what the office suggests beside your own words, and to turn suggestions on. A project's page, its floor sign and the forms for new projects and small jobs can leave the project out.
- **Where a project's text may go:** `--text local` on a new project, small job or routine, or `ai-office project text local`, keeps its text on the models on your computer or network. `private` also allows the models you marked private; `ai-office backend private venice --from-provider` marks those that Venice says are. The office checks it before each request to a model, and pauses a project whose worker's model isn't allowed. `ai-office project text local --new` is for what you start from then on. In the web UI and the building it is on a project's page and floor sign, and in the forms for something new. See [where the text may go](docs/guides/text-rule.md).
- **Your own git:** `ai-office git commit` puts a project's work on a branch of its own in your repository, once you have seen the files, the branch and the message. Your own branch, files and staged changes stay as they are. `ai-office git push` pushes that branch after you agreed to the address, never with force. A sign-off below the message says which models and workers made it; change it with `git.sign_off_template`, or switch it off for a project or the office. No hooks run. In the web UI it is in the *Files* tab of a project, and in the building in the *Finished work* of its floor. See [your own git](docs/guides/git.md).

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

- **Routines:** `ai-office routine add "Sum up what changed in this folder in weekly.md" --every monday --at 08:00` has a small job, or with `--team` a project, done at set times. You approve it once, with a budget per run. What was missed while the office was off is done once, one run goes at a time, and after three that went wrong in a row it stops. `ai-office routine show` has each run with its result and cost. See [Routines](docs/guides/routines.md). In the web UI they are on *Routines*, with what comes up in the next two weeks, and in the building on the calendar in the lobby. A single limit of a routine can be taken away through the API: `null` for it.
- **Small jobs:** `ai-office job start "Summarize the PDF files in this folder"` has one worker do something, without a team or a plan to approve. The result comes in your inbox, to accept or have changed. If the worker is stuck it asks you, and `ai-office job to-project` makes a job that is too large a project. The setting `budgets.job` limits what each may use, at first 500,000 tokens. The CEO says so when one worker can do a new project: approve the team, or choose `ai-office job from-project`. In the web UI it is *Small job* on the projects page, and in the building it is at the reception. See [Small jobs](docs/guides/small-jobs.md).
- **Checkpoints you choose:** say where you want to look before the work goes on: the design, every milestone, the final result, an amount of money, or in your own words. `ai-office project create --checkpoint design` or `ai-office checkpoint add` adds one. The office holds the tasks behind it until you approve, ask for a change or stop, and shows what changed since the one before. With `--notify` it only tells you. See [Checkpoints](docs/guides/checkpoints.md).
- **Checkpoints in the web UI and the building:** see what changed, and approve it or ask for a change, from the inbox, the project or its meeting table; add, change and drop them there, and with a new project.
- **Checkpoints in the plan:** the project manager can propose up to two, each with a reason, for you to keep, change or drop when you approve the plan. `checkpoints.max_proposed` sets how many, `ai-office project checkpoints <number>` for one project, and `checkpoints.default` what every new project starts with.
- **See a project's files:** `ai-office file list`, `file show` and `file download`, also for an office on another machine and as they were at a save point. `ai-office save-point diff --output` saves the changes as a patch. The web UI shows files and changes in the *Files* tab of a project, the building in *Finished work*.
- **Open a project's files on your computer:** `ai-office file reveal` shows one in the file browser, `ai-office file open` opens it in your editor, and `ai-office save-point diff --open` the changes. From WSL that is in Windows' own programs. In the web UI and the building there are buttons for it beside a project's files and changes. It only works at the computer the office runs on: in a browser that `ai-office open` opened there, or one that you say is there.
- **Save points:** the office saves a project's files when you approve its plan, at each accepted task and at the end, with or without git in the project. `ai-office save-point diff` shows what changed, and `ai-office save-point restore <id>` takes the files and the tasks of a paused project back. See [Save points](docs/guides/save-points.md). It needs git on the office's computer; the Docker image has it now.
- **Accept a result, or ask for a change:** a completed project can go on. `ai-office project change "<what to change>"` shows what the project spent, asks you to agree, and brings its team back with what it remembers; `--cost` and `--tokens` limit what the change may use. `ai-office project accept` notes that you are content. In the web UI it is on the project's page. In the building the lobby has a delivery table, with a parcel for each completed project you didn't accept yet. See [Accept a result, or ask for a change](docs/guides/results.md#accept-a-result-or-ask-for-a-change).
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

Older versions, up to 0.5.0, are in [the archive](docs/archive/changelog.md).
