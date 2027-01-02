# Your first AI.Office project

You give the office a task, approve the team and the plan it proposes, answer its questions and collect the result. This takes the small example of a blog post; anything that ends in files in a folder works the same way. For something that one worker can do alone, a [small job](#something-smaller-or-every-week) is quicker.

Each step is given for the terminal, and says where the same is **in the browser**. Use either, or both at once.

You need AI.Office installed ([quick start](../README.md#quick-start)) and a model to connect: a local one or an API key. For workers that run code you also need Docker or Podman; this project doesn't.

## 1. Start the office

```bash
ai-office start
```

The daemon runs in the background and keeps everything in `~/.ai-office/`. `ai-office stop` ends it; nothing is lost.

**In the browser:** `ai-office start --web` starts the web UI too, and `ai-office open` opens it, signed in. A new office shows the next two steps there.

## 2. Choose the models

A new office has no model yet. Connect one. For [LM Studio](https://lmstudio.ai) on this machine, load a model with a context length of at least 16k tokens, start the server in its Developer tab, then:

```bash
ai-office backend connect lmstudio
```

For LM Studio on another machine, turn on "Serve on Local Network" there and add `--url http://<that-machine>:1234/v1`. A hosted provider takes an API key, and bills you for what the office uses:

```bash
ai-office backend connect anthropic --api-key -
```

The CEO takes the model you connect (`--model` names another than the first), and everyone it hires uses the same, since the positions that come with the office name none. Check it:

```bash
ai-office office doctor
```

If the CEO is at a hosted provider and a worker runs on your own computer, that worker's summaries, lessons and facts stay with local models, unless you name another for them.

A small local model, such as `qwen3.5-4b`, runs on modest hardware. For real work, give the CEO, the project managers and the positions you use larger models:

- **A position:** copy it into your folder, then change `default_backend` and `default_model` in the file it names. The change applies within seconds.

  ```bash
  ai-office position new writer --from writer
  ```

  Do the same for `project-manager`, which every team has, and for other positions you expect to hire.

- **The CEO:** it uses the new model from its next turn on.

  ```bash
  ai-office ceo update --backend lmstudio --model <model>
  ```

**In the browser:** *Connect a model* on the first page, later **Settings → Backends**. Positions are under **Settings → Templates**.

## 3. Submit the project

A project lives in a folder inside your home folder (see `workspace_roots`), but not the home folder itself: a project may not contain the office's data folder. In WSL, keep it on the Linux side, not under `/mnt/c`: on a Windows drive the [sandbox can't protect](operations.md#a-project-on-a-case-insensitive-drive) files such as `.env`.

```bash
mkdir -p ~/office-tutorial && cd ~/office-tutorial
```

```bash
ai-office project create "Write a short blog post about offices" --name Blog
```

The CEO analyses the task, writes `.ai-office/project.md` and proposes a team. Follow it live in a second terminal with `ai-office office watch` (Ctrl+C ends it). Commands run in the project folder know which project you mean.

**In the browser:** *Choose a folder* and *Hand in a project* on the first page, later **Projects → New project**. A folder you make there gets git. Follow along under **Activity**. A photo or text file can go with it: *Photos* and *Files* under what you type ([photos and files](guides/files.md)).

## 4. Approve the team

```bash
ai-office inbox
```

The CEO may have questions about the project. Answer them first, and the project manager starts with your answers:

```bash
ai-office project questions
```

```bash
ai-office project answer 1 "For our own website."
```

Then approve the team:

```bash
ai-office approve team
```

The command shows the proposal and asks before hiring. Every team has a project manager. You can change the proposal as you approve it, for example `--budget 5` to cap the cost, or `--set writer-1=proofreader` to fill a slot from another template.

**In the browser:** the proposal is under **Inbox**, and the questions are on the project's page. Changing who fills a slot is only in the terminal yet.

## 5. Answer questions

The project manager now plans. If someone needs a decision from you, it arrives in your inbox. Read it and reply; the answer goes to whoever asked.

```bash
ai-office inbox
```

```bash
ai-office inbox show <id>
```

```bash
ai-office inbox reply <id> "Make it cheerful."
```

**In the browser:** answer under **Inbox**.

## 6. Approve the plan

When the plan is submitted, review it. It is also the Plan section of `.ai-office/project.md`.

The plan may propose one or two [checkpoints](guides/checkpoints.md): moments when the work waits until you have looked. Approving the plan keeps them. `ai-office checkpoint drop` takes one away, and `ai-office checkpoint add` adds your own.

```bash
ai-office approve plan
```

To send it back instead: `ai-office reject plan --reason "Shorter, please"`.

**In the browser:** the plan is on the project's page, with *Approve plan*, and *Reject* to send it back with a reason. Its checkpoints are there too, to keep, change or drop.

## 7. Follow the work

```bash
ai-office board show
```

```bash
ai-office worker list
```

```bash
ai-office worker show <name>
```

You can write to anyone, and take control at any time:

```bash
ai-office message send worker:<name> "Keep it under 200 words."
```

`ai-office worker pause <name>` and `ai-office project pause` stop work within one step; `resume` carries on. If a budget is used up, the project pauses until you raise it with `ai-office project budget`.

**In the browser:** the project's page has the board, the messages and the team, with pause and resume. **Building** shows everyone at work; click someone to talk to them.

When the work reaches a checkpoint, it arrives in your inbox. `ai-office checkpoint show` tells what changed. Then `ai-office checkpoint approve` lets the work go on, and `ai-office checkpoint change "<what to change>"` has it done differently first.

**In the browser:** the same is under **Inbox**, with *See what changed*, *Approve* and *Ask for a change*.

If the work took a wrong turn, the office can take the files and the tasks back to an earlier [save point](guides/save-points.md):

```bash
ai-office save-point list
```

## 8. Collect the result

The project manager declares the project complete once every task is done. The deliverables are in the folder.

```bash
ai-office project status
```

```bash
ai-office events verify
```

Look at the result in the folder, or at what changed since you approved the plan:

```bash
ai-office save-point diff
```

To have something changed, say what: the team goes on with it.

```bash
ai-office project change "Make the title larger"
```

If the folder is in a git repository of yours, `ai-office git commit` puts the work on a branch there. You see the files and the message first ([more](guides/git.md)).

If it is as you want it, accept and archive it:

```bash
ai-office project accept
```

```bash
ai-office project archive
```

**In the browser:** its page has *Accept*, *Ask for a change* and *Archive*, and *Files* shows what changed, and puts it in your own git. **Audit** verifies the event log.

## Something smaller, or every week

A small job has one worker do something at once, in the folder you are in. There is no team or plan to approve, and the result comes in your inbox:

```bash
ai-office job start "Correct the spelling in the blog post"
```

A routine does a small job at set times, while the office is running. You approve it once:

```bash
ai-office routine add "Sum up what changed in this folder in weekly.md" --every monday --at 08:00
```

**In the browser:** *Small job* under **Projects**, and **Routines**. **Memory** has what every worker should know of you.

## Let it use GitHub, your mail or a tool of your own

A connection gives workers the tools of a service. Start with a ready-made one. GitHub asks for a key, which you [make there](https://github.com/settings/personal-access-tokens/new) with only the right to read:

```bash
ai-office connection add github --api-key -
```

Its tools are all off. Turn on two that only read, and have a small job use them, once the one above is done. `--no-web` keeps its worker off the web, so what it reads stays off it too:

```bash
ai-office connection allow github issue_read list_issues
```

```bash
ai-office job start "Sum up the issues of this week" --connection github --no-web
```

A project gets one with `--connection github` too, or later with `ai-office connection give`. A tool that sends something asks you first, in your inbox. An MCP server of your own goes the same way, with its address ([the guide](guides/connections.md#your-own-mcp-server)).

**In the browser:** **Settings**, **Tools**, *Add a connection*. A project has them under *From outside*.

## At the end of the day

When you are done, stop the office. Everything is there when you start it again:

```bash
ai-office stop
```

## Next

- [Small jobs](guides/small-jobs.md), [routines](guides/routines.md) and [checkpoints](guides/checkpoints.md), with everything they can do.
- [Connections](guides/connections.md): let workers use GitHub, your mail or your calendar. [Your own git](guides/git.md): put the work on a branch there.
- [Backups](guides/backup.md): put the office back after a broken disk, or on a new computer.
- [Where the text of a project may go](guides/text-rule.md): keep it on your own models.
- [Position templates](../SCHEMAS.md#position-templates): hire your own kinds of worker.
- [Running the daemon](operations.md) and [reaching it from another machine](deployment.md).
- [CLI reference](cli.md).
