# When the PC, WSL or a model stops

What the office does by itself, and what is left for you.

## The power fails, or WSL is shut down

The office gets no time to stop. This also counts for `wsl --shutdown`, and it can happen when Windows restarts.

**The office:** what was finished is in the database, and so are the tasks and messages. At the next start it removes the containers and locks it left behind. The turns that were running are done again. Projects that were at work are paused, with a notice in your inbox, as a file can be half written.

**You:**

1. Start the office, if it doesn't [start by itself](../operations.md#as-a-service).
2. Look at the files of each paused project, for example with `ai-office save-point diff`. `ai-office office doctor` names the projects that are paused.
3. Run `ai-office project resume <id>` for each, or `ai-office project resume --all` for all that this stop paused. The web UI and the building have a button for it. It leaves what you paused, what ran out of budget and what a restored backup paused, and says why.

- **A connection:** if a worker was just sending something, such as a mail, the office doesn't send it again. It tells you, so you can look whether it arrived.
- **Your own git:** if git says that `index.lock` or another lock exists, it was stopped halfway in your repository. The office leaves that file alone. Check that no git is running, and remove the file that git names.

## The office is stopped in the ordinary way

With `ai-office stop`, or by systemd when Linux shuts down.

**The office:** running turns are interrupted, and their containers removed. After the next start the work goes on; nothing is paused.

**You:** nothing.

## The PC sleeps

**The office:** goes on when the PC wakes. Hours of sleep don't count as a worker or task that stands still, nor for the time a model may take. A routine that missed its time runs once, however often it was missed. The web UI connects again.

**You:** nothing. To let it work through the night, keep the PC from sleeping, in the settings of Windows.

## A model server goes away

For example, LM Studio is closed, crashes or restarts. A cloud service that can't be reached is the same, so this is also what happens **when the network is gone**.

**The office:** tries again for about two minutes, with longer waits in between. If the server is still away then, the agents that use it **wait**. No attempt is used up, no task is blocked, and agents on another backend work on. It looks again after a few seconds, then less often, at most a minute apart. A look costs nothing. Your inbox gets one notice per backend. `ai-office status`, the web UI and the building say what is waited for and since when. When the server answers, the work goes on by itself, also after a restart of the office. Waiting doesn't count as a project that stands still.

**You:** start the server, or check the network. A budget that runs out, or your own pause, still counts at once.

A refusal is not a server that is away: a wrong key, no credit or an unknown model pauses the workers, as below.

**If the server takes the request but never answers,** the office gives up after `model_calls.timeout_seconds` (10 minutes) and tries again.

## The model isn't loaded

**The office:** if the model is unloaded or crashes during an answer, it tries again, as above. If the server says that there is no such model, or that none is loaded, the workers who use it are paused. You get one notice, and their messages wait.

**You:** load the model in LM Studio, or let it load models when they are asked for. Then have the workers go on:

```bash
ai-office backend resume <backend>
```
