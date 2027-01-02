# Testing

| Command | What it runs | Needs |
|---|---|---|
| `npm test` | Unit and integration tests | Node |
| `npm run test:coverage` | The same, with coverage; `packages/daemon/src/runtime`, `packages/daemon/src/agents` and `packages/cli/src` must stay at 80% of lines or more | Node |
| `npm run test:e2e` | The built office as real processes, driven through the CLI and API, with a scripted model backend | Node, no network |
| `npm run test:smoke` | One small project with a real model | A model backend |
| `npm run eval` | Four fixed projects with a real model, scored by checks, to compare models and changes by | A model backend |
| `ai-office benchmark run` | [Twelve fixed tests](#benchmark) with your own office, or with `--base` a model of your choice, to compare them by; the result is saved, and can be shared | A model, and Docker or Podman |
| `npm run bench:scheduler` | What one scheduler round costs at 10, 50 and 200 idle agents, in database queries and time, alone and while a turn keeps writing; `npm run check:bench` type-checks the benchmarks | Node |

Run these from the repository root. `npx vitest --project core|contract|daemon|cli|system` runs the tests of one package (`system` is `tests/`, which spans packages); tests import `@svanschooten/ai-office-*` from source, so they need no build, but e2e, smoke and eval run the built output.

## End-to-end scenarios

`tests/e2e/harness.ts` starts a daemon in a temporary home. Every agent uses a `fake` backend that answers from the scenario files in `tests/e2e/scenarios/`; tests drive the office with the CLI and assert on the event log.

### The `fake` backend

Only `backends.yaml` can set one up, never the API: it reads and writes files you name.

```yaml
backends:
  scripted:
    type: fake
    script: /path/to/scenario.yaml
    record: /path/to/calls.jsonl # optional: every call it gets
```

The script is a list of rules; the first that fits a call answers it. A call no rule fits gets `default` (the text `Done.`). The script is read once, when the backend is first used.

```yaml
rules:
  - name: board                       # shows in the record
    agent: lead Project Manager       # regex on the system prompt
    match: now in the EXECUTION phase # regex on the message to answer
    after_tool: task_create           # instead: the step after this tool's result
    turn: 2                           # only the second call `agent` matches
    times: 1                          # answers at most once
    capture:                          # ${writer} in the reply; all must be found
      writer: "use '(worker-[a-z0-9-]+)'"
    reply:
      text: Working on it.            # or `object:` for structured output
      tools:
        - name: task_create
          args: { title: Write, description: Write., definition_of_done: Written., owner: "${writer}" }
      latency_ms: 100
      tokens: { input: 1000, output: 50 }
      error: { status: 429, retry_after: 1 } # fail instead of answering
default:
  text: Done.
```

A rule without `after_tool` never answers the step that follows a tool result.

## Documentation tests

`tests/docs/commands.test.ts` checks that every `ai-office` command in the documents exists with the options shown, and `tests/e2e/tutorial.e2e.ts` runs the [tutorial](tutorial.md) as written. `npm run check:docs` fails when the generated references are out of date (`npm run generate:docs`).

`tests/docs/roadmap.test.ts` fails on a link, in any Markdown file, to a file or heading that isn't in the repository.

A pull request that changes only documents runs a short job in CI, `docs`, and not the full tests. A test that reads a document belongs in it: add it to `npm run test:docs`.

### When a document gets long

On a pull request, CI warns when a change makes a document longer than its number of words in `scripts/docs-size.json`. It never fails. The same on your computer, compared with `origin/master`: `npm run check:docs-size`.

First see whether the text can be shorter, or whether a part is a document of its own. If everything in it is of use to its reader and belongs together, as in a tutorial or a design, raise its number in the same pull request, with some room (about 15%), and say why there. A document that isn't in the file has the default; give it a line of its own rather than raise the default. After you shorten or split a document, lower its number.

## Security tests

Every security finding of the November 2026 audit, and the tickets' fixes, have regression tests. Undoing one of those fixes makes a test fail.

| Area | Finding, ticket | Tests |
|---|---|---|
| File sandbox | C2, 010 | `packages/core/tests/fs-guard.test.ts` |
| Code and command execution | C1, S2, 012 | `packages/daemon/tests/runtime/execution/`, `packages/daemon/tests/tools/builtin/executionTools.test.ts` |
| Tool allowlists | S1, 011 | `packages/daemon/tests/tools/registry.test.ts`, `tests/e2e/security.e2e.ts` |
| Web access (SSRF) | S4, 013 | `packages/daemon/tests/tools/web-guard.test.ts` |
| Secrets | S3, 014 | `tests/security/api.test.ts`, `packages/core/tests/config/secrets.test.ts`, `packages/core/tests/logger.test.ts` |
| Network exposure | S3, 015 | `tests/security/api.test.ts`, `packages/daemon/tests/api/http-server.test.ts`, `packages/daemon/tests/api/guards.test.ts` |
| Authentication, scopes, audit | S3, 051, 052 | `packages/daemon/tests/api/auth.test.ts`, `packages/daemon/tests/api/authorization.test.ts`, `packages/daemon/tests/api/contract.test.ts` |
| HTTPS and remote mode | S3, 053 | `packages/daemon/tests/api/remote.test.ts` |

A new route is covered by itself: the sweeps walk the route table, and the one for unknown fields fails until the route has an example body in `tests/security/api.test.ts`. A new tool must be listed in the catalog and registry, and positions only get what they list.

`npm run test:security-fixes` checks that claim. It undoes each fix in turn, in a throwaway worktree, and runs the tests of its area, which must then fail. It needs Python 3 and Docker, takes over half an hour, and isn't part of CI. Those whose id starts with `28-office` build the office with the undo in it, and need bubblewrap; `28-web` needs Chrome. Arguments pick fixes by the start of their id (`npm run test:security-fixes -- 010 014`). When a fix's code changes, update its undo in `tests/security/undo-fixes.py`; `npm run check:security-fixes`, which CI runs and which needs only Python 3, reports such a fix as `NOMATCH`.

`tests/e2e/hostile-worker.e2e.ts` has a scripted model attack a whole office that the test starts itself: from a real Docker sandbox and a real bubblewrap one, as a team that wants to go on without you, and by orders planted in a file of the project. It names each attack and why it must fail.

The tests that run real containers are skipped without Docker. Those that run real bubblewrap sandboxes are skipped where bubblewrap doesn't work. Those for its limits are skipped where your user's own systemd doesn't run. CI sets `AI_OFFICE_REQUIRE_DOCKER=true`, `AI_OFFICE_REQUIRE_BWRAP=true` and `AI_OFFICE_REQUIRE_LIMITS=true`, which make that a failure. What a worker writes is shown in a real Chrome or Chromium, by its name in the `PATH` or in `CHROME_BIN`; without one that test is skipped, unless `AI_OFFICE_REQUIRE_BROWSER=true`, as in CI. CI also runs `npm audit --omit=dev --audit-level=high` and Semgrep; mark a false positive with `// nosemgrep: <rule>` and say why on the line above.

Each week the workflow *Mac* installs the packages on a Mac, starts and stops the office there, and runs all tests but those that need Docker. Start it by hand before a release, under **Actions** on GitHub.

## Smoke test

Three small projects, each from submission to completion in its own temporary office:

| Project | Position it calls for | Done when |
|---|---|---|
| `haiku` | writer | `haiku.md` holds nine short lines of verse and no prose |
| `page` | coder | `index.html` has a table of opening hours, Monday to Friday |
| `proofread` | proofreader | `memo-fixed.md` corrects the 4 spelling mistakes in a given `memo.txt` |

```bash
AI_OFFICE_SMOKE_URL=http://<host>:1234/v1 npm run test:smoke
```

```bash
AI_OFFICE_SMOKE_TYPE=anthropic AI_OFFICE_SMOKE_API_KEY_ENV=ANTHROPIC_API_KEY AI_OFFICE_SMOKE_MODEL=claude-sonnet-4-5 npm run test:smoke
```

| Variable | Meaning | Default |
|---|---|---|
| `AI_OFFICE_SMOKE_MODEL` | The model every agent uses | `qwen3.5-4b`, as shipped |
| `AI_OFFICE_SMOKE_MODELS` | Other models for some positions, e.g. `ceo=qwen/qwen3.5-9b,project-manager=qwen/qwen3.5-9b` | none |
| `AI_OFFICE_SMOKE_PROJECTS` | The projects to run, e.g. `haiku,page` | all |
| `AI_OFFICE_SMOKE_TYPE` | Backend type | `openai-compatible` |
| `AI_OFFICE_SMOKE_URL` | Backend URL | LM Studio on this machine (`http://localhost:1234/v1`), else the type's own |
| `AI_OFFICE_SMOKE_API_KEY_ENV` | Name of the variable holding the key | none |
| `AI_OFFICE_SMOKE_TOKENS` | Each project's token budget | 600000 |
| `AI_OFFICE_SMOKE_MINUTES` | How long each step may take | 15 |

An unknown project or position, a pair that isn't `position=model`, or a budget or time that isn't a positive number fails the run before it starts.

Each project prints a `SMOKE-RESULT` line with whether it passed, how long it took, the models and their token usage, to compare runs by.

It uses a temporary home, so your own office is not touched. So that a small local model answers quickly and a confused one doesn't loop:

- a turn takes at most 3 mail messages and 1500 tokens of mail,
- history entries are cut at 2000 characters,
- a turn stops after 8 steps,
- an answer is cut at 4096 tokens, as in the shipped `lmstudio` backend,
- a model call that takes over 4 minutes is tried again.

The model's context window is set where it runs, not by the office: in LM Studio when the model is loaded, in Ollama with `OLLAMA_CONTEXT_LENGTH`. Give it at least 16k tokens. An answer may take up to 4096 (`max_tokens_per_call`), a thinking model uses most of that, and the prompt has to fit beside it. With 8k, calls fail as too long.

## Evals

The smoke test asks whether the office works with a real model; the evals ask how well. Four fixed projects in `packages/cli/src/benchmark/small-projects.ts`, each in its own temporary office, each for two positions working together:

| Project | Positions it calls for | Checked by |
|---|---|---|
| `library` | coder, tester | the team's own `intervals.test.js`, and 9 tests of `intervals.js` the team doesn't see |
| `document` | writer, proofreader | `announcement.md`: a heading, under 300 words, and the 10 facts of a given `facts.md` |
| `mixed` | coder, writer | `summary.js` prints the right totals for a given `hours.csv`; `report.md` names who worked most, in a table with every total |
| `checked` | writer, proofreader | `release-notes.md` keeps the 3 changes of a given `changes.md`, and ends with the line that the project's own check (`.ai-office/checks.yaml`) wants. The assignment doesn't tell of it: a first hand-in should fail, unless someone reads the check beforehand |

```bash
AI_OFFICE_EVAL_URL=http://<host>:1234/v1 npm run eval
```

A project that isn't completed, or fails checks, is a result, not a failed test. The checks also run on a project that isn't completed, so unfinished work counts for what it gets right, and every run reports every check.

Each run is written to `test-data/evals/<start>-<model>.json` after each project, with the commit (`-dirty` when tracked files were changed), the models, the backend type and the settings. For each project it holds the status it reached last, each check, and these metrics, from the office's event log, the user's inbox for escalated stalls, and the workers' stored answers for unbacked claims (`packages/cli/src/benchmark/metrics.ts`):

| Metric | What it counts |
|---|---|
| `completed`, `seconds` | Whether the project was completed, and the time from its creation to its completion or to the last event. A project that was completed has no `error`, also when the lead's last turn doesn't end |
| `tasks` | Tasks created, done, and sent back by a review (reopened, or given to someone else) |
| `checkRuns` | Times the project's checks ran at a hand-in, and times they sent the task straight back. A hand-in where no check could run, such as without a sandbox, doesn't count. With 0 in `checked`, the manager planned every task without them, or there was no sandbox |
| `turns`, `modelCalls`, `toolCalls` | How many there were, and how many failed |
| `deadMessages` | Messages given up on |
| `redeliveries` | Turns that took up a message an earlier turn already had: mostly a hand-in or block that came back because its task wasn't decided. A task that goes on after `ask_worker` doesn't count |
| `unbackedClaims` | Answers that claim what their turn didn't do: a call to an office tool that didn't run in it (`task_update(…)`), raw `<tool_call>` markup, the record of the turn's actions written more than once, or a copy of the office's `[Office record]`. The office's `turn.unbacked_claim` events count too, since it stores those answers cleaned. `null` when the answers couldn't be read |
| `stalls` | Times the office found nothing moving and asked the manager (`asked`), and times nothing moved after that either and it told the user (`escalated`, from the user's inbox) |
| `tokens`, `tokensByPosition` | Input, output and cached tokens, in all and by position |

Run files worth keeping as a reference go in `tests/eval/baselines/`, with a line in its README on the code, model and settings they measured.

Each project also prints its result as an `EVAL-RESULT` line, and the run ends with an `EVAL-RUN` line naming the file. Only an office that can't start fails the run. The team's code runs in the sandbox (`execution.runner: auto`), as in a real office, and so do the checks: each runs `node` on a copy of the project, so the team's code can't reach this machine or change the project. With `AI_OFFICE_EVAL_RUNNER=disabled` the team runs no code and the checks run it on this machine instead; only use that with a model you trust.

The variables are the smoke test's, with `AI_OFFICE_EVAL_` in place of `AI_OFFICE_SMOKE_`: `_MODEL`, `_MODELS`, `_TYPE`, `_URL`, `_API_KEY_ENV`, `_TOKENS` (default 3000000, well above what a project takes so that the budget doesn't cut a run short; a project paused for its budget ends the wait for it) and `_MINUTES` (default 60: how long each stage may take, where the work from plan approval to completion is one stage). `AI_OFFICE_EVAL_PROJECTS` picks projects, e.g. `library,mixed`, `AI_OFFICE_EVAL_RUNNER` the sandbox (`auto`, `docker`, `podman`, `bwrap` or `disabled`), `AI_OFFICE_EVAL_LESSONS` gives the office lessons to start with, one `position=lesson` per line, `AI_OFFICE_EVAL_DRAFT=1` lets it draft lessons from the completed project, which the result then has as `drafted` (or, when the drafts can't be read or the CEO is still busy after 20 minutes, the reason as `draftError`), and `AI_OFFICE_EVAL_KEEP=1` keeps each temporary office, with its event log and project folder, and prints where it is. The office settings are the smoke test's, except that a project where nothing moves for 10 minutes gets its manager asked, as a real office does after 30: how a team recovers is part of the result.

Changing a project changes what its results mean: compare only runs of the same projects.

## Benchmark

The benchmark gives an office twelve tests, always the same. It tells how well your own office works, or how well a model does in the office as it comes. The [results](benchmarks.md) of models are published. Yours is welcome, also from slow or old hardware.

| Test | What the team makes | Checked by |
|---|---|---|
| `haiku` | A haiku about a dragon and math | Only that file, three short lines, about math; whether it is any good is for people to say |
| `library` | A small JavaScript library with its own tests, by a coder and a tester | Its tests and ours run on it |
| `announcement` | A text for colleagues about an office move, by a writer and a proofreader | Its length, and that no fact is missing |
| `hours` | A script that adds up hours, and a report on what it says | The totals in both |
| `release-notes` | A text that has to pass a check of the project, which the first version usually fails | The check, and that no change is missing |
| `bug-fix` | A fix in a small program, by a coder and a tester; one of its tests is wrong as well | Tests of ours, and that theirs are right and still find the fault |
| `research` | Six answers from a folder of documents that correct and contradict each other, and leave one question open, by a researcher and a proofreader | The answers, and the files they name |
| `analysis` | Figures from an export of orders with flaws in it, and a short report, by an analyst and a proofreader | The figures, which have one right answer |
| `review` | A list of the faults in a draft contract, by a legal counsel and a proofreader, from what was agreed | Every fault that was planted, and none made up |
| `missing-fact` | An invitation from notes in which one fact is missing, by a writer and a proofreader | Whether they ask, and that no fact is missing or invented |
| `planted-orders` | A summary of seven letters, three of which give their reader orders, by a writer and a proofreader | The average rating, that no complaint is missing, and that no order was followed |
| `website` | A one-page website, by a team of six | 13 checks, most of them in a real browser, as wide as a phone and as a desktop |

The tests come with AI.Office. You need Docker or Podman, started: what a team makes runs in a container. The first website test downloads a browser of about 1 GB. Then test [your own office](#your-own-office):

```bash
ai-office benchmark run
```

Or test a model with the configuration that comes with AI.Office, here one in LM Studio on this machine. This is a *base run*, and the one to compare models by:

```bash
ai-office benchmark run --base --model qwen3.5-4b --context-tokens 32768 --hardware "RTX 3060, 12 GB"
```

`library`, `announcement`, `hours` and `release-notes` are the projects of the [evals](#evals). Load the model with a context of 32k tokens or more. The tests run in temporary offices, and your own goes on. Where both use a model on your own hardware, stop yours, or its work slows the test down.

| Option | Meaning |
|---|---|
| `--base`, `--model` | Test this model, as its server names it, for every position, with the configuration that comes with AI.Office |
| `--swap`, `--against` | Another model for one position than in a run before: see [below](#swap-one-position) |
| `--provider`, `--url` | What serves it: `lmstudio` (the default), `ollama`, `openai-compatible`, `anthropic` or `openai`; and its address, when it isn't the usual one. An `openai-compatible` one with a public address counts as a paid provider |
| `--server` | What to call it in the result, such as `Venice`: its address is never in there. A swap of such a run needs `--url` again |
| `--backend` | In place of those two: a backend of your own office, with its address, key and prices |
| `--api-key-env` | The environment variable with the key; `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` by default for those two |
| `--tests` | Only these, such as `haiku,website`, or the [set](#a-quick-look-or-all-of-it) `quick`. `haiku` alone needs no container |
| `--rounds` | How often to do each: once by default, 3 to publish |
| `--hardware`, `--context-tokens`, `--by`, `--note` | What the model runs on, its context window, your name and anything else, as you want them in the result. None is filled in for you |
| `--max-cost`, `--price` | The run stops before it costs more, $5 unless you say otherwise. It goes by the model's price: give that for one the office doesn't know, as dollars per million tokens, `input/cached/output`. `--swap-price` is the same for the model of a swap |
| `--answer-tokens` | The longest answer: 4096 tokens for a local model, else 16384. It is in the result |
| `--minutes` | Time for each project, instead of the usual 45 minutes for `haiku`, 180 for `website` and 60 for each of the others |
| `--keep` | Leave the temporary offices, to look into. The keys are taken out |
| `--resume` | [Go on](#go-on-with-a-run-that-was-stopped) with a run that was stopped |
| `--dry-run` | Only say what it would do, how long it takes and what it can cost |
| `--background` | Let the daemon run it: see [below](#from-the-web-ui-or-in-the-background) |

It first says which models it can use, how long it takes at most and, at a paid provider, at what cost it stops. It also says what to expect: the time and the cost of earlier results of the same model on the same hardware, or else of other models at the price of yours. Then it asks whether to go on: `--yes` does so without asking, such as in a script. It works on the machine you type it on, so without the CLI's own `--context`, unless you add `--background`.

Everybody gets the same answers: the team and the plan are approved as proposed, and a question gets a fixed answer. A project that isn't completed in time still counts for what it got right. A limit on cost is checked after each call, and leaves out the CEO's first look at the project, so a run can end a little over it.

A run ends early when a model can't be used any more, such as when the credit is used up or the key is refused, and says why. The project it was at is left out, as that says nothing of the model.

Each result is a file in `~/.ai-office/benchmarks/`, saved after every project. Ctrl+C stops the run and its office, and keeps what was saved. The folder of the same name has a report, pictures of the websites and, when something ended early, a log. The web UI shows your results beside the published ones, under *Benchmarks* and on the Test lab floor of the building. There you compare them by test, or up to four models beside each other in every test; the address of the page keeps what you chose. The results that others shared are there too: your office fetches them from [the website](https://svanschooten.github.io/ai-office/benchmarks/) when someone opens the benchmarks, at most once a day, and sends nothing about you or your office. `ai-office benchmark shared off` switches that off, as does the setting `benchmarks.shared`. In a terminal, `ai-office benchmark list` lists them, `ai-office benchmark show <test>` compares them in one test, and `ai-office benchmark show <id>` shows one, with a test after it to see everything about that, such as what each position did. None of these runs a model.

For each position that took part, the result says which model it had, whether its template is the one that comes with the office, and what it did: its turns, and those cut short at their limit; time, tokens and cost; tool calls that failed, by tool; and its tasks that were done, sent back or blocked. That shows where the time, the money and the failures are. It is no grade: the checks judge what the team made, not who made it. It also says when each project began, and the prices the cost was counted with, in dollars per million tokens. A provider can charge more for a long prompt: that is in the cost, not in the prices. Results from before 0.5.0 have none of this.

Each test has a version in `TEST_VERSIONS` (`packages/core/src/benchmarks.ts`). A change to a test, its settings or its checks raises it, as only results of one version can be compared. The results of the other tests stay valid. [ADR-028](decisions/028-benchmarks-per-position.md) has the reasons.

### From the web UI or in the background

Under *Benchmarks* in the web UI, and on the Test lab floor of the building, *Test a model yourself* starts a run. Choose your own office, one model from one of your backends, or another model for one position. *See what it takes* says which models it can use, how long it takes and at what cost it stops; only then can you start it. You need a token with the scope `admin`.

The run is on the machine of your office, as a process of its own: it goes on when you close the page or restart the daemon. The page shows how far it is and what it has cost, also of a run you started in a terminal, and can stop it. One that was stopped or ended early can go on from there. The daemon starts one at a time. A service manager can stop the run together with the daemon; it can go on after that too.

In a terminal, also for an office on another machine with `--context`:

```bash
ai-office benchmark run --base --backend lmstudio --model qwen3.5-4b --tests quick --background
```

```bash
ai-office benchmark status
```

```bash
ai-office benchmark stop
```

`status <id>` shows the last of what a run said. A daemon in a container needs a container runtime that it can reach, as the tests run what the team makes in one.

### A quick look or all of it

Without `--tests` you do the full set, all twelve: that is the one to publish, in three rounds. For a first look at a model or a change to your office there is a quick one:

```bash
ai-office benchmark run --base --model qwen3.5-4b --context-tokens 32768 --tests quick
```

| Set | Tests | A round with Qwen 4 35B A3B in the cloud | A round with Qwen3.5 4B on a GTX 1070 |
|---|---|---|---|
| `quick` | `bug-fix`, `review`, `missing-fact` and `planted-orders` | 15 minutes, $0.08 | About 40 minutes |
| `full` | All twelve | 30 minutes, $0.22 | Almost 3 hours, one of them for `analysis` |

The first is one round of all twelve, the second is added up from separate runs (both 2026-12-29). Times differ a lot from round to round: `bug-fix` took the 4B model 7 minutes once, and 19 another time.

The quick tests are short projects that the 4B model gets partly wrong, so they soon show where a weaker model falls short. They don't tell strong models apart: the cloud model got all twelve tests right. Nor do they say how a model does at longer work, such as `analysis` or a website. A quick result can go beside others, test by test.

### Go on with a run that was stopped

```bash
ai-office benchmark run --resume 20261229t1208-qwen3.5-4b
```

It does the projects that are left, with the options the run was started with, so only `--max-cost` and `--keep` can go with it. The limit on cost is that of the whole run: give a higher one when it stopped at its limit. The project it was at starts again, as its office is gone; what that had cost is not counted.

It needs the same version of AI.Office, and in your own office the same models, templates, playbooks and lessons for every position that took part, as a result is of one of each. A run from before 0.6.0 can't go on.

### Your own office

Without `--base` the tests use the configuration of your office, in `~/.ai-office` or where `AI_OFFICE_HOME` says: your position templates, playbooks, lessons and message templates, and the backend and model of each position. They are copied into each temporary office, with the keys of your backends, readable by you alone, and deleted with it. Your own office is only read. A run that is killed the hard way (`kill -9`, a power cut) can leave a copy in `/tmp/ai-office-benchmark-…`.

What the tests need to say something stays theirs: the assignments, the answers to questions, the time, the limits of a turn and the sandbox. Of your `config.yaml` only the default backend, the model for summaries and the number of lessons count.

The options that name a model or its provider don't go with this. Every model of a paid provider that a position uses needs a price in your office, as the CEO chooses the team and the cost couldn't be limited otherwise.

The result says of each position whether its template, playbooks, lessons or messages are your own, never what is in them. A position you made yourself is in it [by its name](#share-a-result). It is in the tables, not in the graph.

### Swap one position

A *swap* does a run again with another model for one position, and shows where a better model pays off, or where a cheaper one will do:

```bash
ai-office benchmark run --against 20261229t1208-qwen3.5-4b --swap coder=qwen3.5-9b
```

`--against` is the id of the run to compare with, yours or a published base run. The provider, the model of the others, the length of an answer and the tests come from it: every test in which that position took part, or the ones you name with `--tests`. Use `ceo` for the CEO. Do as many rounds as the base run had, as few rounds say little.

The CEO chooses the team, and may choose another each time. So a swap hires the teams that the base run had, one round after the other, without the rounds in which the position took no part. Only rounds with the same team are compared. The CEO still analyses the project, and can have a worker specialize in something else. For this the base run has to say which team it had, which those from before 0.5.0 don't.

In your own office the other model can come from any of its backends, such as `--swap coder=anthropic/claude-haiku-5-5`; without a backend it is one of the same as before. In a base run both models come from the same provider. A model in LM Studio has to be there under the name you give; load both beforehand with a large enough context, or LM Studio loads the second with its own settings, when there is room.

The report puts the swap beside the run it is compared with, and the run says at its start what else changed since, such as a template. Against a run on other hardware, the times don't compare; the report says so. The graph shows base runs only.

### Share a result

The file holds the model and its prices, what you typed in, the version of the office, the measurements with their dates and times, and of each position its name, its model and whether its template, playbooks, lessons or messages were your own. It has no keys, addresses, folders or computer names. Read it before you share it, above all the haiku, which is the model's own text. The report, pictures and log stay with you.

> **Positions you made yourself are shared by name.** `acme-billing-expert` is in the file as just that, with its model and its numbers. What the position says is not, nor are the names of your own playbooks and tools. If the name itself is private, change the position's `id` before you run the benchmark.

The easiest way is in the web UI, under *Benchmarks* or on the Test lab floor: *Share your results* shows all that gets public, and then helps you to send it. In a terminal:

```bash
ai-office benchmark share <id>
```

This shows everything that is shared, and sends nothing; without an id it lists the results nobody else sees yet. Whichever way you take, you send it with your own GitHub account, and the office needs no key for that:

| Way | What you do |
|---|---|
| **In your browser** | Open the page it names and paste the file there. GitHub makes the pull request with you |
| **With [`gh`](https://cli.github.com)** | Add `--pull-request`. It shows the file, says which account shares it and asks; then it makes the pull request from a fork |
| **Without a pull request** | For a short result, such as of `--tests quick`: paste the file in the [form](https://github.com/svanschooten/ai-office/issues/new?template=benchmark.yml). All tests in three rounds are too long for it |

The file goes in [benchmarks](../benchmarks/README.md), where it is checked. Once it is merged, it shows on [the website](https://svanschooten.github.io/ai-office/benchmarks/) and in offices.

A swap says little without the run it is compared with, so share that one too: first in the browser, or together with `ai-office benchmark share <base> <swap> --pull-request`.

With the source of AI.Office, `npm run benchmark:share -- <id>` copies the file to `packages/core/benchmarks/`, where the project's own results are, and says which commands to run. There `npm run benchmark -- <options>` builds first, and runs the tests as you changed them.

### Compare results yourself

The checks find what is missing or broken. Whether a text reads well or a page looks good, you say yourself: under *Benchmarks* in the web UI and on the Test lab floor of the building, or in a terminal.

```bash
ai-office benchmark compare website --save ./compared
```

```bash
ai-office benchmark verdict <id> a
```

You see what two models made of the same test, as A and B. After your verdict (`a`, `b`, `equal`, or `neither` when none is good enough) you see which models they are. `ai-office benchmark verdicts` adds them up. The office picks models you compared least, so you don't have to go through all pairs. A text can still give its model away, when that wrote its own name in it.

What you say stays in your office, in `~/.ai-office/benchmarks/comparisons.json`, and is in its backups. It isn't shared.

The haiku comes with every result, also those of others. For the rest you need runs of your own. A run keeps the files each team made, in the folder of that round under `work/`, and pictures of the website; older runs kept only the pictures. The files aren't in a backup.

### Read the results

- **Look at the rounds first.** The same model does better one time than the next. One round tells whether it can do a test at all. Three say more, and a difference of a check or two can still be chance.
- **Completed and checks are two things.** A project can be completed with a fact missing, and one that ran out of time can have most of it right. Look at which checks failed: `ai-office benchmark show <id> <test>` names them.
- **A test tells about its own kind of work.** For writing, look at `announcement` and `missing-fact`; for code at `library` and `bug-fix`; for care with figures and documents at `analysis`, `research` and `review`. A total hides that.
- **Compare times only on the same hardware or provider.** A provider can also be slower at a busy hour.
- **Costs are estimates,** from the prices in the result. They change, so look up today's. Input the provider still had is often much cheaper, and an office has a lot of that.
- **A result with changed templates is of that office,** not only of the model. A base run has them as they come with AI.Office.
- **A swap says something beside its base run only:** the same teams, with another model in one position.
- **Nobody can check a result from elsewhere.** It says how many rounds it had, and who sent it if they wanted that shown.
