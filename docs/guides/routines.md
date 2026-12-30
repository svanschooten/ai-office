# Routines

A small job that comes back can start by itself, at set times:

```bash
ai-office routine add "Sum up what changed in this folder in weekly.md" --every monday --at 08:00
```

Adding it is your approval of each run. A run is a [small job](small-jobs.md), and its result or question comes in your inbox. Try it at once, and see what became of the runs and what they cost:

```bash
ai-office routine run R1
```

```bash
ai-office routine show R1
```

- **When:** `--every` takes `day`, `weekday`, days such as `monday,thursday`, or `month=15` for a day of the month; `month=31` is the last day of each. `--at` takes one or more times, such as `08:00,13:30`, by the clock of the computer the office runs on.
- **What a run may use** is `--tokens` and `--cost`, or else `budgets.job` in the settings.
- **A project instead of a small job:** with `--team`, each run gets a team. The office approves its team and plan for you, so a budget is needed. Questions and requests for staff still come to you. It has the same [checkpoints](checkpoints.md) as any new project: your default ones, and those its plan proposes. A run waits for you at each, and the next one doesn't start before that.
- **If the office was off,** the run it missed is done once when it is on again, however many it missed. While a routine is paused, nothing is made up for.
- **One run at a time:** if the last run isn't done, the next is skipped. When a new run starts, the project or job of the one before is archived; its files stay. While something else is at work in its folder, another routine say, it waits until that is done, which is no failure.
- **When it goes wrong three times in a row,** the routine stops, and your inbox says why. That counts runs that failed, that couldn't start, or that were skipped because the last one waits for you. Have it go on with `ai-office routine resume R1`.
- **Positions, playbooks and checks** in the folder are shown to you when you add the routine. If they change later, a run doesn't start until you accept them: run or resume the routine yourself, and it asks.
- **Change it** with `ai-office routine edit R1 --at 09:00` (a limit you don't name stays), stop it for a while with `routine pause`, and take it away with `routine remove`.

**In the web UI** all of this is on *Routines*, with the runs of the coming two weeks. In the building it is on the calendar in the lobby, with a note on it when a routine stopped.

In the API these are at `/api/v1/routines`; changing one takes the scope `approve`.
