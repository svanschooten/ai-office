# What the office remembers of you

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
- A change counts from each worker's next turn. The text of what you remove or change is erased from the office's database, and the event log never had it. What was already made with it stays, and so does a backup made before. The office's own copy from before an upgrade has it until the next upgrade.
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
