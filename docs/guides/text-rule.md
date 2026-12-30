# Where the text of a project may go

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
- **It is about models only.** What workers look up on the web or in a connection can hold your text too. Turn those off apart, with `--no-web` and [connections](connections.md).
- **A lesson or fact that you approve** is the office's, and goes to the models of your other projects too.

Mark models as private when their provider says that it keeps nothing. Venice says so for each of its models, and the office can take that over:

```bash
ai-office backend private venice --from-provider
ai-office backend private venice                   # which are marked
```

**In the browser:** *Which models may get its text* is on a project's page and floor sign, and in the forms for a new project, small job or routine. What new ones get is in the settings, under *Privacy*. Private models are marked in the form of a backend, which can take them over from the provider as well.

The office takes the provider's word for it. For another provider, read what it promises and name the models yourself. A backend is local by its address. A server on your network that passes the text on to a provider looks local too, so don't trust the rule with one of those.
