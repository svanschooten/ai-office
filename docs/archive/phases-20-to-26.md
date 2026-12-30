# Phases 20 to 26: results, small jobs, connections, 0.5.0 to 0.7.0

The research and design first, then the phases as they were on 2026-12-30. What was still open then has a [ticket](../roadmap.md).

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
  See [the web UI on your phone](../tickets/29-phone-app.md).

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
  in is [untrusted content](../decisions/024-marking-untrusted-content.md) (ADR-024). Text from outside, private data and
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
give away something private. Lessons stay as [designed](benchmarks.md#what-a-run-uses).

### In the building

The building follows the features, in the style it has: the notification setting where
the other settings are, a delivery table with finished work, a front desk for small jobs,
and a calendar on the wall for routines. Later a replay of what happened while you were
away.

### Left out

More users, a marketplace, dozens of chat apps, and companies that run themselves. Others
do those, and they don't suit an office for one person who stays in charge.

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
      git runs, and what may be started ([ADR-029](../decisions/029-save-points-and-opening-files-on-the-desktop.md)).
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
      ([ADR-030](../decisions/030-checkpoints-you-choose.md)).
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
      ([ADR-031](../decisions/031-small-jobs.md)).
- [x] A job that is too large offers to become a project.
- [x] Both in the web UI and at the reception of the building.
- [x] The CEO may propose the short road for a new project; you choose it.

## Phase 24: Routines, and release 0.6.0 (done)

[Design](#routines).

- [x] **At set times,** in the CLI: add, pause, run now, and the history with results and
      costs ([ADR-032](../decisions/032-routines.md)).
- [x] The same in the web UI and on the calendar of the building.
- [x] A budget per run, one run at a time, and what happens after a missed or failed one.
- [x] Release 0.6.0 (2026-12-30), with all of phases 17 to 24: documentation, tutorial, website, versions,
      changelog, npm.

## Phase 25: Connections and memory

[Design](#connections-and-memory).

- [x] An ADR first, on what may go in and out, where an MCP server runs and where its
      keys are kept ([ADR-033](../decisions/033-connections.md)).
- [x] **Connections that only read,** in the CLI: GitHub and GitLab, with a key.
- [x] Given from the start, to a small job, a project or the runs of a routine.
- [x] The same in the web UI and the building.
- [x] Tools that send, with *ask first* and an answer that can be remembered.
- [x] [Signing in with a browser](tickets/25-browser-sign-in.md), for Gmail and Google Calendar.
- [x] [Answering a service](tickets/25-service-questions.md) that asks you something first.
- [x] **Memory:** facts to approve, change and delete, in the CLI and the clients
      ([ADR-034](../decisions/034-what-the-office-remembers-of-you.md)). Both those you write yourself and those the
      office proposes, which is off at first.
- [x] **A rule per project** for where its text may go ([ADR-036](../decisions/036-where-a-projects-text-may-go.md)), in the CLI,
      the web UI and the building. Venice was tried as a backend with the benchmarks.
- [x] A test that a benchmark run gets no connections and no memory.
- [x] **Tests with orders planted in what a connection brings in:** a worker that follows
      them still can't send, reach another project, or turn a tool on.

## Phase 26: Your own git, and release 0.7.0 (done)

[Design](#your-own-git).

- [x] An ADR first: which git runs with whose settings and hooks, what is asked and when,
      and what the message says by default ([ADR-035](../decisions/035-your-own-git.md)).
- [x] **Commit a project's work** to a branch of your repository: in the CLI, then in the
      web UI and the building, with the files, the message and the branch to look at first.
- [x] **The sign-off:** a template with variables, on by default, with a switch for the
      office and for a project.
- [x] **Push the branch** once you agreed. A pull request goes through a connection.
- [x] [Release 0.7.0](tickets/26-release-0.7.0.md) (2026-12-30), with phases 25 and 26: documentation, tutorial, website, versions,
      changelog, npm.

## Also done, from "Optional, for later"

- [x] **Moving a project from the clients:** `ai-office project move`, and *Change
      folder* in the web UI and the building, while the project is paused
      ([how](../operations.md#moving-a-projects-folder), 2026-12-29).
