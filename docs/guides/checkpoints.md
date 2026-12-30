# Checkpoints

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
| `cost=5` | when its models cost that many dollars; this needs models with a [price](../../SCHEMAS.md) |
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

A project isn't completed while a checkpoint waits for you, and asks about those it never reached at its end. You can change and drop each one until you answered it. Agents can't. When you go back to a [save point](save-points.md), a checkpoint whose tasks are open again comes again.

A checkpoint costs time: the team waits for you.
