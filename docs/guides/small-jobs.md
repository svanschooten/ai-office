# Small jobs

For something that needs no team, have one worker do it:

```bash
ai-office job start "Summarize the PDF files in this folder in summary.md"
```

It works in the folder you are in, or in that of `--dir`, which has to be there. There is no team and no plan to approve: starting it is your approval. The worker works in the same sandbox as any other, with the same checks, and the office saves the files before and after ([save points](save-points.md)).

Your inbox gets the result. Then accept it or [ask for a change](results.md#accept-a-result-or-ask-for-a-change), with the job's id:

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

You can also choose that when the CEO doesn't say so, as long as the team isn't approved. The worker gets your own words, also what you changed or added in `project.md`, and your answers to the CEO's questions. A budget you set in the proposal goes along. A project with [checkpoints](checkpoints.md) can't become a job: drop them first.

- **Its budget** is `budgets.job` in the settings, 500,000 tokens at first. `--tokens` and `--cost` set another for one job, and with `job continue` they add to what it used. It counts the tokens of every call, also those a provider has cached. At the limit the job is paused, and your inbox says so.
- **Who does it** is the position `assistant`. `--position coder` picks another, and `--backend` and `--model` another model.
- **Everything else** goes as with a project: `ai-office project show`, `pause`, `resume`, `cancel` and `archive`, and `ai-office task` and `save-point`. Give the job's id: `ai-office job list` has it. Only [checkpoints](checkpoints.md) are not for jobs: the result comes to you anyway.
- **One at a time in a folder:** a job doesn't start in a folder where a project or another job is at work.
- **Nobody checks the work** but you: there is no project manager to do so. For work that matters, a project is better.

In the web UI:

- Start one with **Projects → Small job**, or in the building at the *Reception* in the lobby. An admin can also choose the position and the model there, under *More choices*.
- When the worker is stuck or its budget ran out, answer it or let it use more in the **Inbox**, on the job's page, or in your tray in the penthouse. *Make it a project* is there too.
- When the CEO proposes a team for a project, *Do it as a small job* is beside *Approve team*, on the project's page and at the *Meeting table* on its floor.
- The job's page and the *Delivery table* have what the worker wrote, with *Accept* and *Ask for a change*.
- To tell a worker something while it is at work, use *Messages* on the job's page, or the *Post box* on its floor.

In the API it is `POST /api/v1/jobs`, with the scope `approve`. A job is in the list of projects, with `"kind": "job"`.
