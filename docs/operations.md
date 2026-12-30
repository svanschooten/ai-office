# Running the daemon

## Start and stop

```bash
ai-office start
```

`start` runs the daemon in the background with the same Node.js as the command, waits until it answers `/health` (`--timeout`, default 60 s) and prints its address and the context your CLI uses. If it doesn't start, for example because of an invalid configuration, `start` prints why and exits with a non-zero code.

`ai-office start --foreground` runs it in the terminal instead, until it is stopped: use it in containers and under a service manager.

`ai-office start --web` also starts the [web UI](../clients/web/README.md) beside it, on `http://127.0.0.1:5310`; with the daemon running already it starts only that. It is a process of its own, so restarting the office leaves it as it is.

- Its settings are variables of the environment, such as `AI_OFFICE_WEB_PORT` for another port ([all of them](../clients/web/README.md#running-it)).
- What it prints is in `web.log` in `~/.ai-office/log`. Where it listens is in `~/.ai-office/web.json` while it runs.
- `ai-office stop` ends it with the daemon. `status` and `office doctor` say whether it answers.
- `--foreground` starts the daemon only.

`stop` starts no new turns and interrupts the running ones; their messages wait. It waits up to `shutdown.timeout_seconds` (default 30) and returns once the daemon process has exited (for a daemon on another machine, once it no longer answers).

The next start brings back the workers of active projects, each with the template version it was hired with, and work carries on.

After a crash, projects that were staffing, planning or executing are paused, with a notice in your inbox. Check their files, then run `ai-office project resume`. Nothing is analysed again.

### When the office can't start with your settings

A change to a setting that is read at startup can be wrong in a way that only shows then: a port that is taken, a certificate that isn't there, a log folder the office can't write. The office then goes back to the settings it last ran with and tells you why, in your inbox, in the web UI, and as the answer to `ai-office office restart` or `start`. What you saved stays in `config.yaml`: correct it or change it back, and restart.

- The daemon keeps the settings it runs with in `~/.ai-office/last-settings.json`, readable by you alone. Without that file, as at the very first start, there is nothing to go back to and the daemon exits with the error.
- Only `config.yaml` is covered. If `backends.yaml` or the CEO's position doesn't load, the daemon doesn't start.
- The previous settings may be less strict than the new ones, for instance without TLS. Look at the notice after you tightened something.

## Compare completed projects

```bash
ai-office project results
```

It lists completed projects, newest first, also those you archived after that. **Total time** runs from creation to the last completion. **At work** is the time in which at least one agent had a turn, so waiting for you doesn't count. Cost is an estimate, and says so when a model has no price. Add `--all` for small jobs and the runs of routines.

## Be told what waits for you

```bash
ai-office inbox --watch --notify
```

Leave this running in a terminal. It lists your inbox, and tells you when something new waits for you or a project is completed. What waited already is only counted, also when you switch its kind on, and several at once are told as one. A notification names the project and what is asked, not what is in it, as others may see your screen. You approve and answer in the office itself.

Try it first. This shows a popup, makes a sound and changes the title of the terminal, whether they are on or not, and says how each was sent:

```bash
ai-office notifications test
```

`ai-office notifications` shows what is on. Switch a kind or a way with `on` or `off`, which takes an admin token, as every setting does:

```bash
ai-office notifications on sound
```

- Kinds: `approvals`, `questions`, `answers`, `budgets`, `problems` and `finished` are on at first. `gitignore` is off: a team changed a `.gitignore`, which can [hide files from you](#save-points). So is `other`: that is what can wait, such as lessons to look at.
- Ways: `popup` and `title` are on at first, `sound` is off.
- They are the section `notifications` of `config.yaml`, so you also find them in the settings of the web UI and the building. They hold for every terminal that watches, and apply at once.

Where the popup shows depends on where you run the command:

| Where | Popup |
|---|---|
| WSL and Windows | One of Windows, under the name Windows PowerShell. A click opens the web UI if it runs on this machine |
| Mac | One of macOS |
| Linux with a desktop | One of the desktop, through `notify-send` (package `libnotify-bin` on Debian and Ubuntu) |
| Over SSH, or Linux without those | One of your terminal, on the computer you sit at. kitty, iTerm2, WezTerm and Ghostty support it, and Windows Terminal from 1.26, a preview at the end of 2026, where you switch it on in its settings first. Others ignore it, and leave you the title and the sound |

### In the browser

The web UI and the building do the same while a page of the office is open, also in the background. The bell in the top bar shows what is on, with a switch and a test for each kind and way; in the building it is also in the control panel of the engine room.

- Allow popups once per browser, with the button there. A click on one opens the project, or its floor if you were in the building.
- Browsers show popups only for a page on `localhost` or on `https`: on this computer, through an SSH tunnel, or with Tailscale Serve. On a plain `http` address in your network you still get the sound and the number in the title.
- While you use a page of the office there is no popup or sound, as you see it there: only the number changes. They come again once you look elsewhere, or do nothing on the page for two minutes.
- With several tabs open, one of them tells you. A browser makes no sound in a page you haven't clicked in yet; the popup then makes its own.
- With a browser and `inbox --watch --notify` both open, both tell you.

### In a terminal

The office can't tell whether your terminal showed the popup. In tmux, that needs `set -g allow-passthrough on`.

## Upgrading

```bash
ai-office stop
```

This also stops a web UI started with `start --web`.

```bash
cp -a ~/.ai-office ~/.ai-office-backup
```

```bash
npm install -g @svanschooten/ai-office@latest
```

```bash
ai-office start
```

```bash
ai-office office doctor
```

The first start brings the database up to date, and an older version can't open it after that. So the office first makes a copy by itself: `office.db.before-upgrade-from-` and a number, in `~/.ai-office`. The next upgrade replaces it. To go back, stop the office, install the older version, delete `office.db-wal` and `office.db-shm`, and put the copy in the place of `office.db`. The [changelog](../CHANGELOG.md) says what each version asks of you.

- The copy holds your API keys and tokens. Keep it as private as the original, and delete it when you no longer need it.
- The web UI comes along with the CLI, in the same version. From 0.4.0 there is nothing to build; start it with `ai-office start --web`.
- If you ran the web UI from a clone before 0.4.0, stop that one: it holds port 5310.
- Installed from the source: `git pull`, `npm ci`, `npm run build`, `npm run build:web`, then `npm install -g ./packages/cli`.
- With a [service](#as-a-service), stop and start that instead, and install its unit again if Node.js or the program moved.
- From 0.1.0, start 0.2.1 once first.

## Who is signed in

A browser that signed in, with a link of `ai-office open` or a token, stays so for 12 hours, or with `--remember` until it is unused for 30 days, a year at most. A restart of the office doesn't end it.

```bash
ai-office session list
```

`ai-office session end <id>` signs one out; revoking its token (`ai-office token revoke <id>`) signs out every browser that used it. Both are also under **Settings → Access**.

## Logs

The daemon writes one file per day, `office-<date>.log`, in `log_directory` (default `~/.ai-office/log`).

- Files older than `logging.retention_days` are removed (default 30; `0` keeps them all).
- Each line is a JSON object with `timestamp`, `level`, `message` and the entry's fields. Lines from a worker's turn also carry `actor`, `workerId`, `projectId` and `turnId`.
- Secret-named fields are redacted.
- `logging.level` sets what is written. `logging.format` only affects the terminal output of a foreground daemon.

`ai-office office logs` reads them through the daemon (`admin` scope). With this machine's daemon down, it reads the files directly.

```bash
ai-office office logs -f
```

```bash
ai-office office logs -n 1000 --json | jq 'select(.turnId == "…")'
```

What a background daemon prints before it can log, such as a crash while starting, is in `startup.log` in `~/.ai-office/log`.

## Doctor

`ai-office office doctor` checks:

| Check | Fails or warns when |
|---|---|
| configuration | A file is invalid, also one changed since the daemon started |
| unknown fields | A field in `config.yaml`, `backends.yaml` or a position is one the office doesn't know, such as a typo. It does nothing. `start` and the daemon's log say so too |
| backend | A backend doesn't answer (fail) or doesn't offer a configured model |
| api key | A literal key is in `backends.yaml`; move it to `secrets.yaml` with `backend update <id> --api-key -` |
| web search | No search service or no key for it, so `web_search` finds nothing. The key is not tried, as a search counts towards your plan |
| execution runner | No sandbox is available, so execution tools are off |
| position network | A project's positions can't be read. It also lists where code that agents run has the network: by `config.yaml`, a [position](positions.md#the-sandbox) or a hired worker |
| network, certificate | Others could reach the daemon unsafely, or a certificate expires |
| permissions | A file with secrets (`secrets.yaml`, the credentials, TLS keys) can be read by others |
| folder | A project's workers reach the office's home or config folder, or work on a case-insensitive drive (see below) |
| save points | There is no git, so no [save points](#save-points) are made |
| disk space | Less than 1 GB (warn) or 200 MB (fail) is free |
| database | Migrations are pending, or the schema is newer than this build |
| database integrity | SQLite's quick check finds `office.db` damaged (fail), or it can't be checked, such as when it is locked (warn). The check changes nothing. For damage: `ai-office stop` (or stop the service, if the office runs as one), move `office.db` aside with its `-wal` and `-shm` files, and put back those of a [backup](#upgrading). Without one, the next start makes an empty office |
| projects standing still | Nothing, when a project stands still. It names the projects that are paused or wait for you, each with the command that gets it going again ([below](#projects-that-stand-still)), and warns only when the office's records can't be read. The check changes nothing |

It exits with 1 if anything fails. With this machine's daemon not running, it checks the installation all the same.

### Projects that stand still

When you come back after a week, `projects standing still` says why nothing happens: which projects are paused or wait for you, since when, and the command that gets each going again. Waiting for you is normal, so it never makes the doctor fail.

```text
OK   projects standing still: 2 projects stand still
  Order form (since 2026-12-20): it used up its budget, and is paused. Raise its budget first: ai-office project budget <id> --cost <dollars>. Then resume it: ai-office project resume <id>
  Website (since 2026-12-22): it waits for your approval of its team. ai-office approve team <id>
```

It lists the five that wait longest, and counts the rest. `ai-office project resume` is refused until the limit that ran out is raised.

### A project that reaches the office's folder

A project can't be inside the office's home folder or contain it, such as your whole home folder `~`: its workers could read the stored keys and change the office's settings. New ones are refused. One from before is paused when the daemon starts, and you get a notice. The office doesn't resume it, analyse it again or hire for it until it is in another folder. You can still read it and delete it.

- To go on with it, make a new folder, copy your own files there and [change the project's folder](#moving-a-projects-folder), then `ai-office project resume <id>`. It keeps its tasks, plan and team. From `.ai-office`, copy `project.md`, `project.json`, `notes` and `checks.yaml` (without it the project loses its required checks), after reading them; for a project inside the office's folder also `positions` and `playbooks`, after reading them; for a folder that holds the office's home, such as `~`, `.ai-office` is the office itself, so never copy, move or delete it as a whole.
- To end it, delete it: `ai-office project delete <id>`. This loses its tasks, plan and team. A completed, failed or cancelled project can be archived instead: `ai-office project archive <id>`.
- Replace your keys if you don't trust what its workers may have read.

Before 0.3.0, a project moved to another folder left its workers in the old one, so that is warned of as well; the daemon moves them to the project's folder when it starts.

### A project on a case-insensitive drive

On a Windows drive (such as `/mnt/c` in WSL), and usually on a Mac's disk, `.env` and `.ENV` are the same file. The sandbox protects `.env`, `.git` and `.ai-office` by mounting over those names, so code that agents run gets past it with another spelling: it can read your `.env`, write git hooks that later run on your machine, and add position templates that grant tools. Mounts can't prevent this, so the office warns: in the inbox when a project is created in or moved to such a folder, and here for every project that isn't archived.

- Keep projects on a case-sensitive drive: in WSL the Linux side, such as your home folder. On a Mac, add a volume with the format APFS (Case-sensitive) in Disk Utility, and list its folder in `workspace_roots`, with your home folder if you keep projects there too.
- Keep no secrets in a project that stays, and replace any that agents could have read.
- Before you move one, look in `.git/hooks`, `.git/config` and `.ai-office` (`positions`, `playbooks`, `notes`, `checks.yaml`) for anything you didn't put there, or clone the repository afresh: a copy takes along what code may have planted.
- To move one, copy its folder and [change the project's folder](#moving-a-projects-folder).

The office tells by asking for a file in the folder under another spelling, so a Linux folder that ignores case counts too, and a case-sensitive one on `/mnt/c` doesn't. Folders inside a project that differ from it in this are not looked at, and on some network drives the office can't tell and says nothing.

### Moving a project's folder

The office moves no files: you move or copy the folder, then say where it is.

1. If the project is under way, pause it: `ai-office project pause <id>`.
2. Move or copy its folder yourself, `.ai-office` included. In a folder without it, the project has no document or notes. The browser warns you of that before it changes the folder, the command after.
3. Tell the office: `ai-office project move <folder> <id>`. In the browser, use **Change folder** on the project's page, or beside its floor in the building.
4. Go on: `ai-office project resume <id>`.

The new folder has to be one a new project could have ([project folders](../SCHEMAS.md#project-folders)), and with the office on another machine it is a folder there. If it holds position templates, playbooks or checks, as a moved project's folder may, you see which and are asked first: look at them, as agents may have written them. The workers the project has hired move with it.

In the API it is `PATCH /api/v1/projects/<id>` with `{"rootDirectory": "/new/folder"}`. For a folder with such files it answers `confirmation_required` and lists them; send `"acceptOfficeFiles": true` as well once you have looked. A token limited to projects can't move one.

## Small jobs

For something that needs no team, have one worker do it:

```bash
ai-office job start "Summarize the PDF files in this folder in summary.md"
```

It works in the folder you are in, or in that of `--dir`, which has to be there. There is no team and no plan to approve: starting it is your approval. The worker works in the same sandbox as any other, with the same checks, and the office saves the files before and after ([save points](#save-points)).

Your inbox gets the result. Then accept it or [ask for a change](#accept-a-result-or-ask-for-a-change), with the job's id:

```bash
ai-office project change "Half as long" <id>
```

If the worker can't go on, your inbox has its question. Answer it, and the job goes on:

```bash
ai-office job continue <id> "Leave out the drafts"
```

If it turns out to be too much for one worker, make it a project. The worker leaves, its files stay, and the CEO proposes a team:

```bash
ai-office job to-project <id>
```

The other way round also works. When you create a project and the CEO thinks one worker can do all of it, it says so with the team it proposes. You choose: approve the team, or have one worker do it:

```bash
ai-office job from-project <id>
```

You can also choose that when the CEO doesn't say so, as long as the team isn't approved. The worker gets your own words, also what you changed or added in `project.md`, and your answers to the CEO's questions. A budget you set in the proposal goes along. A project with [checkpoints](#checkpoints) can't become a job: drop them first.

- **Its budget** is `budgets.job` in the settings, 500,000 tokens at first. `--tokens` and `--cost` set another for one job, and with `job continue` they add to what it used. It counts the tokens of every call, also those a provider has cached. At the limit the job is paused, and your inbox says so.
- **Who does it** is the position `assistant`. `--position coder` picks another, and `--backend` and `--model` another model.
- **Everything else** goes as with a project: `ai-office project show`, `pause`, `resume`, `cancel` and `archive`, and `ai-office task` and `save-point`. Give the job's id: `ai-office job list` has it. Only [checkpoints](#checkpoints) are not for jobs: the result comes to you anyway.
- **One at a time in a folder:** a job doesn't start in a folder where a project or another job is at work.
- **Nobody checks the work** but you: there is no project manager to do so. For work that matters, a project is better.

In the web UI:

- Start one with **Projects → Small job**, or in the building at the *Reception* in the lobby. An admin can also choose the position and the model there, under *More choices*.
- When the worker is stuck or its budget ran out, answer it or let it use more in the **Inbox**, on the job's page, or in your tray in the penthouse. *Make it a project* is there too.
- When the CEO proposes a team for a project, *Do it as a small job* is beside *Approve team*, on the project's page and at the *Meeting table* on its floor.
- The job's page and the *Delivery table* have what the worker wrote, with *Accept* and *Ask for a change*.
- To tell a worker something while it is at work, use *Messages* on the job's page, or the *Post box* on its floor.

In the API it is `POST /api/v1/jobs`, with the scope `approve`. A job is in the list of projects, with `"kind": "job"`.

## Routines

A small job that comes back can start by itself, at set times:

```bash
ai-office routine add "Sum up what changed in this folder in weekly.md" --every monday --at 08:00
```

Adding it is your approval of each run. A run is a [small job](#small-jobs), and its result or question comes in your inbox. Try it at once, and see what became of the runs and what they cost:

```bash
ai-office routine run R1
```

```bash
ai-office routine show R1
```

- **When:** `--every` takes `day`, `weekday`, days such as `monday,thursday`, or `month=15` for a day of the month; `month=31` is the last day of each. `--at` takes one or more times, such as `08:00,13:30`, by the clock of the computer the office runs on.
- **What a run may use** is `--tokens` and `--cost`, or else `budgets.job` in the settings.
- **A project instead of a small job:** with `--team`, each run gets a team. The office approves its team and plan for you, so a budget is needed. Questions and requests for staff still come to you. It has the same [checkpoints](#checkpoints) as any new project: your default ones, and those its plan proposes. A run waits for you at each, and the next one doesn't start before that.
- **If the office was off,** the run it missed is done once when it is on again, however many it missed. While a routine is paused, nothing is made up for.
- **One run at a time:** if the last run isn't done, the next is skipped. When a new run starts, the project or job of the one before is archived; its files stay. While something else is at work in its folder, another routine say, it waits until that is done, which is no failure.
- **When it goes wrong three times in a row,** the routine stops, and your inbox says why. That counts runs that failed, that couldn't start, or that were skipped because the last one waits for you. Have it go on with `ai-office routine resume R1`.
- **Positions, playbooks and checks** in the folder are shown to you when you add the routine. If they change later, a run doesn't start until you accept them: run or resume the routine yourself, and it asks.
- **Change it** with `ai-office routine edit R1 --at 09:00` (a limit you don't name stays), stop it for a while with `routine pause`, and take it away with `routine remove`.

**In the web UI** all of this is on *Routines*, with the runs of the coming two weeks. In the building it is on the calendar in the lobby, with a note on it when a routine stopped.

In the API these are at `/api/v1/routines`; changing one takes the scope `approve`.

## Connections

A connection lets workers use a service, such as the issues, pull requests and code of a private repository on GitHub. It goes through MCP, the common way to give a model tools. They read through it, and can send too, such as a comment on an issue, after asking you. How it is made safe is in [ADR-033](decisions/033-connections.md).

**1. Make a key** that can do no more than it needs. On GitHub that is a [fine-grained token](https://github.com/settings/personal-access-tokens/new), for only the repositories it is about, with only rights to read. If workers should send too, give it the rights to write for that and no others. It is the one limit that holds whatever a model does.

**2. Add the connection.** This asks for the key, without showing it in your shell history:

```bash
ai-office connection add github --api-key -
```

For GitHub this gives only its tools that read. Add `--sending` to get those that change and send too. GitLab has both at its one address.

**3. Look at its tools, and turn on what you want.** They are all off at first. You see all that a model gets of each, also what it says of its arguments. A tool that is on is either *allowed* or *asks first*. One that the service says only reads is allowed, so workers use it without asking you. Any other asks first:

```bash
ai-office connection show github
```

```bash
ai-office connection allow github issue_read list_issues
```

`--ask` makes a tool ask first, also one that reads. `--without-asking` allows one beforehand; then what workers send with it goes out unseen.

**4. Give it to a project** or small job. Its workers have it from their next turn on; `--position researcher` gives it to only those:

```bash
ai-office connection give <project> github
```

Or give it from the start, to a small job, a project or each run of a routine. `--no-web` keeps its workers off the web, and `github=researcher` gives it to that position only:

```bash
ai-office job start "Sum up the issues of this week" --connection github --no-web
```

### A call that asks

When a worker calls a tool that asks first, nothing is sent. The call waits in your inbox, and you are told of it. Its task waits too, while other work goes on. You see the service, the tool, the worker, the project and everything that will be sent:

```bash
ai-office connection calls
```

```bash
ai-office connection approve <id>
```

```bash
ai-office connection refuse <id> "Not this week"
```

The office sends exactly what you saw, once, and the worker gets the answer. With `--remember` your answer counts for that tool from then on: it is allowed, or off, in every project with this connection. A worker can have at most five calls waiting.

- **A call that you allow later** is not sent when the tool changed, was turned off, or the project no longer has the connection. The call is closed and the worker is told. It is also closed when the project ends or the worker is gone.
- **When the answer is lost,** or the office stops while sending, the call may or may not have been done. It is never tried again by itself: look at the service.
- **Who may answer.** In the API, allowing and refusing take the scope `approve`, and remembering takes `admin`. A reply to the inbox item sends nothing.

**In the web UI** you add a connection and turn on its tools in **Settings, Tools**, and in the building at the workbench in the engine room. A project's page and its floor sign show under *From outside* what it has, let you change that, and list what went out. The forms for a new project, a small job and a routine have the same choice.

### When the service asks you something

A service can want a yes of your own before it does a call, also for a tool that you allowed without asking. Google does so before it changes an appointment. Its question goes to your inbox, with the call it is about:

```bash
ai-office connection calls
ai-office connection call <id>
ai-office connection answer <id> yes
ai-office connection answer <id> no
```

- **The office never answers for you,** and the words are the service's own, not the office's. Give no password there. When it asks for something to fill in, `connection call` names it: answer with `--set <name>=<value>`.
- **You have 10 minutes.** After that the office says no, and the worker is told. It also says no when the project ends or the office stops.
- **To be asked once** for such a tool, set it to *Allowed*: then only the service asks you. Do that only when you know that it asks each time.
- **A choice such as *Always allow* in the service's own question** is kept by the service, not by the office. With the tool set to *Allowed* here as well, nobody asks you any more. To be asked again, set the tool to ask first in the office.
- **A choice such as *Deny* in it** goes to the service when you answer yes, as part of your answer. To refuse, answer no.
- **A yes in the terminal** shows the question first and asks if you are sure. `--question <id>`, as `connection call` prints it, answers only that one.
- A question that sends you to another page, or asks for a password, key or code, is not passed on: the call then fails.

### A call in the web UI and the building

- **What a tool may do** is set under **Settings, Tools**: press **Tools** on the connection, and choose *Off*, *Ask first* or *Allowed* for each. **All tools at once** sets them together, but never turns on one that changed since you agreed: read that one and set it by itself. Choosing *Allowed* for a tool that doesn't say it only reads asks you to confirm it.
- **GitHub** is added with only reading, unless you choose **Also tools that send** in the form.
- **A call that waits** is a card in the **Inbox**, on its project's page, and in the building in your tray, in the mail room and in the chat with the worker. It has everything that will be sent; when that is long, scroll in its box. Press **Allow this call**, or **Refuse** and say why if you like. **Remember for this tool** does what `--remember` does, and takes the scope `admin`. There is no reply to write and nothing to dismiss: the card goes when you put it away after your answer, or when you leave the page.

- **What a service says is not trusted.** What a tool answers is marked as from outside, like a web page. It can still fool a model, so think of who can write there: anyone can open an issue in a public repository.
- **What workers read goes to the models they run on.** `ai-office connection project <project>` shows which backends those are.
- **The web is on beside it.** So a worker that was fooled can put what it read in an address it opens. `ai-office connection log <project>` shows every call, address and search since the project had a connection. What code does in a sandbox with a network isn't in there. `ai-office connection web <project> off` turns the web off for a project, also in the sandbox.
- **A tool that changes goes off.** If the service gives a tool another text or other arguments, workers no longer get it, and your inbox says so. `connection show` has both texts, and `connection allow` agrees to the new one. The office looks at least once an hour while the tools are used, and with `ai-office connection check github`.
- **At most 20 tools** for one project: each costs tokens in every call, and a small model loses its way.
- **When it fails three times in a row,** it is left alone for five minutes and your inbox says why. Give another key with `ai-office connection key github --api-key -`.
- **GitLab** works the same, with `connection add gitlab`. Its key has to be a fine-grained token with *MCP tool: Execute*. For your own GitLab, use a name of your own and `--url https://<address>/api/v4/mcp`.
- **Any other MCP server** with an address works with a name of your own and `--url`. One on your own network needs `--local`. The office doesn't start servers itself. For Gmail and Google Calendar you sign in with Google ([how](#gmail-and-google-calendar)); other services where you sign in with a browser don't work yet.
- **Project managers** and the CEO never have a connection.

In the API these are at `/api/v1/connections` and `/api/v1/projects/<id>/connections`. Adding one or turning on tools takes the scope `admin`, giving one to a project `approve`.

### Gmail and Google Calendar

These take no key: you sign in with Google. In the web UI, choose *Add a connection* and then *Gmail* or *Google Calendar*; it walks you through the steps below. In the terminal:

```bash
ai-office connection add gmail
ai-office connection add google-calendar
```

**1. Make your own Google client.** Google wants to know which app asks. It is free, only for your own account, and you do it once for both. Open [Google's setup page](https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true), choose or create a project, and give the client a name such as *AI Office*. Leave *Desktop app* and *Use this client for an AI-powered agent* as they are, agree to the policy and press *Continue*.

**2. Give the office the client ID and secret** that Google shows. The ID ends in `.apps.googleusercontent.com`. They are kept in `secrets.yaml`, readable by you alone, and never shown again. In the terminal, `--client-id <id> --client-secret -` reads the secret from stdin.

**3. Choose what it may do.** By default it can only read. *Read, send and change* (`--sending`) adds writing drafts and sending mail, or adding, changing and deleting appointments. It never asks to delete or label mail. Each call asks you first, unless you say otherwise. For some actions, such as adding an appointment, Google also wants you to [confirm it to Google itself](#when-the-service-asks-you-something).

**4. Sign in.** Open the address the office shows. Google may warn that it hasn't verified the app: it is your own client, so press *Advanced* and then *Go to …*. Leave the boxes ticked.

After that, turn on tools and give the connection to a project, as above.

**When the browser is on another computer,** such as your phone, or a laptop that reaches the office over SSH, the page Google sends you to can't load: it is on the office's own computer. Copy its whole address from the top of the browser (it starts with `http://127.0.0.1`) and paste it where the office asks, or run `ai-office connection sign-in <name> --address "<address>"` within 10 minutes. `--no-wait` shows the address and returns at once.

**When Google ends the sign-in,** your inbox asks you to sign in again: press *Sign in again* on the connection, or run `ai-office connection sign-in <name>`. Its tools and projects stay. Google ends each sign-in after 7 days while the project is in *Testing*; you find that under [Audience](https://console.cloud.google.com/auth/audience), where you can publish it.

**To stop,** remove the connection. The office withdraws its access at Google where it can; while another connection uses the same project at Google, it only forgets its own sign-in, as withdrawing would end both. You can always withdraw access yourself at [myaccount.google.com/connections](https://myaccount.google.com/connections). `ai-office connection forget-google` forgets your client ID and secret.

## What the office remembers of you

Tell the office once what holds for all your projects, and every worker gets it:

```bash
ai-office memory add "I write British English"
ai-office memory list
ai-office memory edit M1 "I write American English"
ai-office memory remove M1
```

- **At most 20 facts,** of up to 300 characters: each worker reads them all.
- **What you say about a project goes first,** when the two don't agree.
- **They go to the models that work for you,** also those of a provider such as Anthropic or OpenAI. So don't have the office remember a password, or anything that may not leave your computer.
- **Leave a project out** with `--no-memory` when you create it or start a small job, or later with `ai-office project memory off <id>`.
- A change counts from each worker's next turn. The text of what you remove or change is erased from the office's database, and the event log never had it. What was already made with it stays, and so does a backup you made before.
- Benchmarks never get them.

The office can also suggest facts. This is off at first:

```bash
ai-office memory suggest on
ai-office memory proposals
ai-office memory approve P1          # or --text "…" to say it in your own words
ai-office memory reject P1
```

- When a project or small job is done, a model reads what you typed for it: answers, reasons to turn something down, and changes you asked for. It gets nothing that a worker wrote, or that comes from a file or the web. That is one model call, by the CEO's model; choose another with `memory.backend` and `memory.model`, in the web UI under *Settings* or in `config.yaml`.
- No worker gets a suggestion before you approve it. You see the words of yours that it comes from.
- One you turn down is erased. The office doesn't keep that you did, so it can come up again.
- It takes nothing from projects you left out. Leave one out later, and what it had kept of your words there is erased at once. `ai-office memory suggest off` stops it; what it still kept of your words is then erased when the next project is done, or when the office starts.

You need a token with the scope `approve` to change them, and one that isn't limited to some projects. Turning suggestions on or off needs `admin`.

**In the browser:** the **Memory** page has the facts, the suggestions and the switch for them. In the building it is the notebook in the penthouse, with a slip in it while a suggestion waits. A project's page and its floor sign have *Use what the office remembers of me*, and so do the forms for a new project or small job, to leave it out from the start.

## Where the text of a project may go

A project's text goes to the models that work on it. Say per project which those may be:

```bash
ai-office project create "Sort my medical letters" --text local
ai-office project text private <id>
ai-office project text local --new     # for every new project
```

| Rule | Models that may get the text |
|---|---|
| `anywhere` | Any. This is how it starts |
| `private` | Those on your computer or network, and those you marked private |
| `local` | Only those on your computer or network |

- `--text` works for `job start` and for a routine too.
- **It holds for every model:** those of the workers, the CEO, and what summarizes or drafts lessons and facts. The office checks it before each request.
- **The CEO has to be allowed as well,** as it reads a project to propose a team. If its model isn't, creating the project is refused. Move the CEO with `ai-office ceo update`. A small job doesn't need the CEO.
- **Make it stricter while people work on it,** and the project is paused if one of their models isn't allowed. Your inbox says whose. Move them with `ai-office worker update`, or change the rule, and go on with `ai-office project resume <id>`.
- **What was sent before** can't be taken back.
- **It is about models only.** What workers look up on the web or in a connection can hold your text too. Turn those off apart, with `--no-web` and [connections](#connections).
- **A lesson or fact that you approve** is the office's, and goes to the models of your other projects too.

Mark models as private when their provider says that it keeps nothing. Venice says so for each of its models, and the office can take that over:

```bash
ai-office backend private venice --from-provider
ai-office backend private venice                   # which are marked
```

**In the browser:** *Which models may get its text* is on a project's page and floor sign, and in the forms for a new project, small job or routine. What new ones get is in the settings, under *Privacy*. Private models are marked in the form of a backend, which can take them over from the provider as well.

The office takes the provider's word for it. For another provider, read what it promises and name the models yourself. A backend is local by its address. A server on your network that passes the text on to a provider looks local too, so don't trust the rule with one of those.

## Checkpoints

A checkpoint is a moment where you want to look at the work before it goes on. There are none by default. Add them when you create a project, or later:

```bash
ai-office project create "A web shop for my pottery" --checkpoint design --checkpoint result
```

```bash
ai-office checkpoint add "before the web pages are built"
```

| When | It comes |
|------|----------|
| `design` | when the design is ready |
| `milestones` | at each milestone, and again after your answer |
| `result` | when the project manager completes the project and the required checks passed; approving it completes the project and accepts its result. It comes again when there is work after it |
| `cost=5` | when its models cost that many dollars; this needs models with a [price](../SCHEMAS.md) |
| your own words | when you say |

With `--notify`, `checkpoint add` makes one that only tells you, while the work goes on.

**The plan can propose some too,** two at most, each with a reason. You see them with the plan: `ai-office checkpoint drop` or `edit` changes one, and approving the plan keeps the others. One that you changed is yours, and stays when the plan is revised. How many it may propose is the setting `checkpoints.max_proposed`, 0 for none; long research may need more, and a small model is better off with 0. A project can have its own number, and your own checkpoints don't count:

```bash
ai-office project checkpoints 4
```

**To have the same ones in every new project,** put them in the setting `checkpoints.default`. With `--checkpoint`, a project starts with those you name instead, and with `--no-checkpoint` without any.

**In the web UI** they are under *Overview* of a project, and in the building at its meeting table. One that waits for you is in your inbox too: there you see what changed, approve it, ask for a change or pause. The form for a new project has them under *Checkpoints*.

**The office holds the work, not the model.** Once the tasks are on the board, the project manager says which of them must be finished for the checkpoint. Until then no task is handed out. After that all others wait for you, those made later too, except the ones that the manager says can go on meanwhile. With more than one checkpoint, only the next holds work back: once you answered it, the manager is asked for the tasks of the one after it. `ai-office checkpoint list` and `show` have which, and `show` also has the tasks that came along because the work for the checkpoint builds on them. If the manager is wrong, say it yourself:

```bash
ai-office checkpoint edit C1 --after T1,T2 --meanwhile T5
```

**One that you add while the work runs goes first.** A task that is in progress goes on, but no other is handed out until the project manager says which tasks the checkpoint is for, or that it comes after another one. `checkpoint show` says so in that case. If that is wrong, name its tasks with `checkpoint edit`.

Those you give with the project come in the order you name them, unless the tasks for a later one are all needed for an earlier one. So name them in the order you want to look.

When it is reached, it is in your inbox. Look at what changed since the checkpoint before it, or since the start:

```bash
ai-office checkpoint show
```

- `ai-office checkpoint approve` has the work go on.
- `ai-office checkpoint change "<what to change>"` puts your words on the board as a task. The checkpoint comes again once that is done; one for an amount doesn't.
- `ai-office checkpoint stop` pauses the project. The checkpoint still waits for you when you resume it.

In the API, send the `reachedAt` of the checkpoint you looked at with your answer. It is refused with `conflict` when the checkpoint was reached again since then.

A project isn't completed while a checkpoint waits for you, and asks about those it never reached at its end. You can change and drop each one until you answered it. Agents can't. When you go back to a [save point](#save-points), a checkpoint whose tasks are open again comes again.

A checkpoint costs time: the team waits for you.

## Accept a result, or ask for a change

A project is complete when its project manager says so and the required checks pass. Look at the result, then accept it, or have something changed:

```bash
ai-office project accept
```

```bash
ai-office project change "Make the header blue, and add a contact page" --cost 1
```

In the web UI the project's *Overview* has both. In the building they are at the *Delivery table* in the lobby, and at the *Finished work* of the project's floor.

You don't have to do either: a completed project stays complete, and can be archived. Accepting notes that you are content, and when.

Asking for a change makes the project go on at once, without a new plan to approve:

- It first shows what the project spent, and what the change may use. `--cost` and `--tokens` are on top of what was spent so far. Without them the change may use what is left of the budget, or has no limit when the project has none.
- Your words become a task on the board, and the project manager gets them. The project isn't complete again before that task is closed. To call the change off, run `ai-office task cancel <id>`, and have the manager complete the project; a [small job](#small-jobs) is completed by it.
- The team comes back with what it remembers. Until then its workers stay with the project, and use no model. If the project manager has left, the project pauses, and your inbox has the new one to approve.
- For a large change with a plan of its own, create a new project in the same folder once this one is archived.

## A project's files

See what the team made, also when the office is on another machine:

```bash
ai-office file list
```

```bash
ai-office file show src/app.js
```

```bash
ai-office file download report.pdf
```

`list src` shows a folder, `--at S2` the files as they were at a [save point](#save-points), and `--output` says where a download goes. The files are the same as those of a save point: what a `.gitignore` leaves out, `.env` files and files above 10 MB are not among them. A file above 200 kB, or one that isn't text, can be downloaded but not shown. Workers wrote them, so look at a script or program before you run it.

### Open them on this computer

At the computer the office runs on, you can also open them in your own programs:

```bash
ai-office file reveal src/app.js
```

```bash
ai-office file open src/app.js
```

`reveal` shows the file in the file browser, or the project's folder without a path. `open` opens it in an editor, and `ai-office save-point diff --open` does that with the changes. The office looks for the editors it knows, such as Visual Studio Code, Cursor, Zed, Sublime Text and Notepad++. `ai-office file editors` lists those it found, and `--use <id>` chooses one, as does `desktop.editor` in the settings.

- It works on Windows, macOS and a Linux desktop. From WSL it opens the programs of Windows. Visual Studio Code then asks once whether it may open files from `wsl.localhost`, which is where Windows sees them.
- It takes an `admin` token. The commands are refused over SSH, for an office on another computer (also through a tunnel) and in Docker. Use `file download` there.
- An editor gets one file. It gets no folder, nor a file such as `.code-workspace`: these can hold tasks and settings that an editor runs, and a worker may have written them. For the same reason no file is opened with its default program.
- `reveal` can't show a path with a comma in it on Windows, as Explorer would split it.

In the web UI and the building the same is there as buttons beside the files and the changes, for a browser that is at the office's computer:

- One that `ai-office open` opened by itself is. One that signed in with a printed link or a token isn't, as that can be anywhere.
- Is it, all the same? Then say so with **Open files on this computer**, below the list of files or in **Settings → Access**. It is only offered at a `localhost` address. That can be a tunnel from another computer too: leave it off there, or the files open on a screen you don't see.
- **Settings → Access** shows which browsers may, and stops it for the one you use. Signing a browser out ends it as well.

In the web UI the files are in the *Files* tab of a project, and in the building in the *Finished work* of its floor: what changed between two save points or since one, line by line for a small change, and all files, with downloads.

## Save points

The office saves a project's files when you approve its plan, each time the project manager accepts a task, and when the project is completed. So you can see what changed, and go back:

```bash
ai-office save-point list
```

```bash
ai-office save-point diff
```

Without more, `diff` compares the files as they are now with the first save point. `diff S2 S3` compares two, `--patch` shows the changes themselves, and `--file <path>` only those of one file. `--output changes.patch` saves the changes on your computer, to use with `git apply`.

To go back, pause the project first, and look at what it would do:

```bash
ai-office save-point restore S3 --dry-run
```

```bash
ai-office save-point restore S3
```

- It takes back **every** change since then, your own included. It makes a save point first, and says which, so you can undo it.
- Files that a save point left out stay as they are, also when they would be saved now: ignored then and no longer, too large then, or in a git repository of their own. It names them first.
- Files get the permissions they had. Empty folders don't come back.
- The tasks go along: one that was finished after the save point, or that someone was working on, is open again. The project manager and the owners of those tasks hear of it when you resume the project.
- A completed project can be compared, not taken back. If you want that, [ask for a change](#accept-a-result-or-ask-for-a-change) first, then pause it.
- What happened outside the files, such as a changed database, stays as it is.

They are made with git, in `save-points` in the office's home folder. A project needs no git for it, and one that has it keeps its own history, branches and settings as they are. Not in a save point are:

- what a `.gitignore` leaves out, and `node_modules`;
- `.env` and `.env.*`, as they can hold keys;
- files above 10 MB, and git repositories that were inside the project at the first save point; `save-point list` names them. Of a repository that came later the files are saved, without its `.git`;
- what only you or the office writes in `.ai-office`: positions, playbooks, checks, `project.md` and the workers' notes.

A worker can change a `.gitignore`, and so hide files from you. The office compares each `.gitignore` with how it was at the first save point. `save-point list` and `save-point diff` name those that changed, and the files that are hidden since. To be told when it happens, switch that on:

```bash
ai-office notifications on gitignore
```

A project of more than 100,000 files or 1 GB gets none; a `.gitignore` can bring it below that. The office keeps the first save point and the newest 100, and deletes them with the project. Until then they hold every version of a file, also one that was deleted from the project: if a key ended up in a file, replace the key.

## Your own git

When a project's folder is in a git repository of yours, the office can commit the work there. It does nothing by itself: you see the files, the branch and the message first.

```bash
ai-office git commit --dry-run
```

```bash
ai-office git commit
```

The commit goes on a branch of its own, `ai-office/<name of the project>`, that starts at the commit you are on. `--branch` names another. Your own branch, your files and what you had staged stay as they are, so you can look at the commit, merge it, or delete the branch. The next commit of the project goes on top of it.

- In it are the files that the project changed since you approved its plan. `--file` picks some of them. What [save points](#save-points) leave out stays out, such as `.env` files.
- A file that you had changed but not committed when the project began has work of your own too. It is marked, so that you can leave it out.
- `--message` gives your own text; without it you get the project's name, the tasks that were done, and the sign-off below.
- A branch that the office didn't make, or that you are on, is refused. So is one where you changed the same files since the office's last commit.
- **No hooks run,** also none that check your code: the project's workers can write them. Files with a filter, such as those of Git LFS, are refused, and commits aren't signed.

To push the branch, after you saw the commit and the address:

```bash
ai-office git push
```

The branch starts at the commit you are on. So commits of your own that you didn't push yet go along, and it names them first. It uses your own login, as git keeps it. A remote with more than one address is refused. It never pushes with force, and a push that would need you to type a password fails. What is pushed can't be taken back. `ai-office git list` shows the commits, and where they went.

In the web UI this is under **Files → Your own git** on a project's page, and in the building in the *Finished work* of its floor: tick the files, change the message, commit, and push.

### The sign-off

Below the message, the office says how the work was made:

```text
Assisted-by: AI.Office 0.7.0 (claude-haiku-5-5)
Office-Project: Order form
Office-Tasks: T1, T2
Office-Workers: Jordan (coder), Sam (tester)
```

`ai-office git sign-off off` leaves it out for a project, and the setting `git.sign_off` for all. In the web UI and the building, that is a tick below the message, and **Settings → Office**. `git.sign_off_template` has the lines. It can name `project.id`, `project.name`, `routine.name`, `tasks`, `workers`, `models`, `checks`, `approved.by`, `office.version`, `date`, `tokens` and `cost`, each between `{{` and `}}`. `Signed-off-by` isn't in it, as that is often a legal statement by a person; `git.signed_off_by` adds it in your name.

## As a service

### Linux (systemd)

The daemon and the web UI each become a service, so that both are back after a restart of the machine. One of your own, without root:

```bash
ai-office office service install --user
```

```bash
systemctl --user daemon-reload
```

```bash
systemctl --user enable --now ai-office.service ai-office-web.service
```

`loginctl enable-linger` keeps them running while you are logged out, and starts them with the machine. Stop an office you started by hand first (`ai-office stop`). `ai-office stop` also stops the services, until you start them again or the machine restarts.

A system service runs as an ordinary account, never as root:

```bash
sudo "$(command -v node)" "$(command -v ai-office)" office service install --run-as office
```

`--print` shows the units without writing them, and `--no-web` leaves out the web UI. The units record the Node.js, programs and home folder of the command that wrote them: run `install` again after moving any of them, or to add the web UI to a service from before 0.4.0. The web UI's [own settings](../clients/web/README.md) are taken along from the environment, such as `AI_OFFICE_WEB_PORT=5400 ai-office office service install --user`. API keys named by `api_key_env` go in `~/.ai-office/environment` as `NAME=value` lines (`chmod 600`); to choose a name of your own through the CLI, web UI or API, list it in `~/.ai-office/config/api-key-variables.txt` too, one name per line (see [keys](../SCHEMAS.md#backends)); keys given with `backend connect` or `--api-key` are kept in `~/.ai-office/config/secrets.yaml` instead and need nothing more. The output of a service also goes to the journal (`journalctl --user -u ai-office`, or `-u ai-office-web`).

### Windows (WSL2)

Install [WSL2](https://learn.microsoft.com/en-us/windows/wsl/install) and, in it, Node.js and the office, as in the [quick start](../README.md#quick-start). Keep your projects in WSL too, not under `/mnt/c` ([why](#a-project-on-a-case-insensitive-drive)). For workers that run code, turn on WSL integration in Docker Desktop, or install Docker in WSL. Running the office on Windows itself is not supported yet.

Then put it in the Start menu of Windows:

```bash
ai-office office shortcut
```

**AI.Office** there starts the office if it doesn't run and opens it in your browser, signed in. It opens no window; when something goes wrong, a message says what. `--at-sign-in` also starts the office, without opening it, when you sign in to Windows. `--remove` removes both.

- WSL stops a few seconds after the last program that Windows started in it has ended, also when a systemd service still runs there ([Microsoft](https://learn.microsoft.com/en-us/windows/wsl/systemd)). So the shortcut leaves one small process waiting until the office stops. An office you started in a terminal ends when you close the last one; `ai-office start --web --stay` waits in that terminal.
- If you installed the [service](#linux-systemd) too, the shortcut starts that. The service alone isn't enough: it runs only while WSL does.
- API keys in your shell's profile are not known to the shortcut: put them in `~/.ai-office/environment`, as for a service.
- Run the command again after moving Node.js or the CLI, such as after `nvm install`. It needs a WSL that has `wslg.exe`: `wsl --update`.

### macOS (launchd)

Save as `~/Library/LaunchAgents/com.ai-office.daemon.plist`, with your paths (`which node`, `npm root -g`):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.ai-office.daemon</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/node</string>
    <string>/usr/local/lib/node_modules/@svanschooten/ai-office/node_modules/@svanschooten/ai-office-daemon/dist/server.js</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key>
  <dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardErrorPath</key><string>/tmp/ai-office.err</string>
</dict>
</plist>
```

```bash
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.ai-office.daemon.plist
```

## In a container

```bash
docker build -t ai-office .
```

The image runs the daemon as the user `node`, with its home folder in the volume `/data`. The CLI is inside: `docker exec <name> ai-office …`.

### Projects and the execution sandbox

Workers' commands run in sandbox containers that **the host's Docker** starts. The daemon only asks for them, through the host's socket, and the host resolves the folders to mount. So a project folder must have **the same path** inside the daemon's container as on the host, and be writable by the user the daemon runs as:

```bash
docker run -d --name office \
  --user "$(id -u):$(id -g)" \
  --group-add "$(stat -c %g /var/run/docker.sock)" \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -v "$HOME/office-data:/data" \
  -v "$HOME/projects:$HOME/projects" \
  --add-host host.docker.internal:host-gateway \
  -p 127.0.0.1:5300:5300 \
  ai-office
```

Create `~/office-data` first, so that it is yours. In `/data/config/config.yaml` set `workspace_roots` to the project folder. A backend on the host, such as LM Studio, is at `http://host.docker.internal:<port>`; point the shipped one there with `ai-office backend update lmstudio --url http://host.docker.internal:1234/v1`.

**Whoever can use the Docker socket controls the host.**

- Prefer a rootless Docker and mount its socket instead (`-v "$XDG_RUNTIME_DIR/docker.sock:/var/run/docker.sock"`), which limits that to your own account. Then run the container as `--user 0:0`: that is your account on the host.
- With Podman, mounting its API socket (`podman.socket`) at the same place should work through the same Docker client; this setup is untested.
- Without a socket the daemon works, but `execute_code` and `execute_command` are unavailable; `doctor` says so.

### Reaching it from outside the container

The daemon listens on loopback, which in a container is the container's own. To publish it, follow [running the office on another machine](deployment.md): create a token first, then listen on all of the container's addresses with TLS, and restart.

```bash
docker exec office ai-office token create --name laptop --scopes read,interact,approve
```

```yaml
# /data/config/config.yaml
server:
  host: 0.0.0.0
  tls: self-signed
  allowed_hosts: [localhost]
```

```bash
docker restart office
```

`docker exec office ai-office tls fingerprint` prints the fingerprint to pin. `-p 127.0.0.1:5300:5300` keeps the published port on the host's loopback; remove the address only on a private network.
