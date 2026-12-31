# Phases 15 to 19: shared benchmarks

Done. The research and design first, then the phases.

## Shared benchmarks: research and design

Looked into on 2026-12-29: how results of many people and models can show which
model suits which position. The cloud models are the upper baseline, a 4B model on
an old game PC the lower one.

### What there is

- **Six tests, one model for the whole team,** three rounds to publish, and the
  [results](benchmarks.md) in the repository and the npm package. An office gets
  new ones only when it is updated, and the website shows none.
- **The result format is strict** and holds no keys, addresses or folders. There is
  a command and a form to share a file.
- **It needs a clone,** a build and a pull request by hand, so few will share.
- **It ignores your office.** Each test runs with the shipped templates.
- **Nothing is measured per position,** while the evals already count tokens that
  way, and can give each position its own model. The events hold the rest: each
  model call and tool call names its worker, how long it took and whether it failed.
- **The current results are of office 0.2.0.** They are kept apart by version of the
  tests, not of the office, although what the office tells its workers changed a
  lot since.

### What others found

- [AgentCARD](https://arxiv.org/abs/2606.20629), a benchmark by role: mixed teams were
  up to 44% more accurate than teams of one model at the same cost, or matched the
  best of those at up to 12 times lower cost. Which role needs the strong model
  depends on the kind of work.
- [AgentOpt](https://arxiv.org/abs/2604.06296): at the same accuracy, the dearest
  combination of models cost 13 to 32 times the cheapest. Trying all combinations
  is not needed: a good search found nearly the best with 62 to 76% fewer runs.
- [X-MAS](https://arxiv.org/abs/2505.16997) compared 27 models by domain and function:
  which is best differs for each.
- [Aider](https://aider.chat/docs/leaderboards/contrib.html) keeps its public results
  as data files in its repository, and takes new ones by pull request.

These are results of other systems than this one, from their abstracts. They are a
reason to measure per position, not a prediction of what we will find.

### What a run uses

**Your own configuration,** by default: your position templates, playbooks and
lessons, and the backend and model of each position. A run copies them into a
temporary office, so your projects and your office stay untouched.

**The tests fix the rest,** or results say nothing: the assignments, the answers to
questions, the time, the limits of a turn and the sandbox.

| Run | Templates | Models | For |
|---|---|---|---|
| **Yours** (default) | Your own | As in your office | How good is my office? |
| **Base run** | The shipped ones, no lessons | The same for every position, the CEO too | How good is this model? |
| **Swap** | As the run it is compared with | One position gets another model | Where does a better model pay off? |

Trying every combination is not feasible: three models in a team of four, the CEO
included, make 81. Three base runs and a swap of each position to each of the two
other models make 11.

**A swap needs a fixed team.** In five of the six tests of today the CEO chooses the
team, so two runs can differ in more than the model that was swapped, and most of all
when that is the CEO's. A swap therefore gets the team of the run it is compared with,
as `website` names its team now. What the CEO's own model adds by choosing a team is
measured apart, without a fixed one.

**A result says what it is of,** so that only like is compared:

- the version of each test. Each gets its own, so that a new test leaves the results
  of the others valid. Today one number covers all;
- the version of the office, as what it tells its workers matters;
- for each position that took part: its model, and whether its template, playbooks
  and lessons are the shipped ones or changed, with a hash. The version a template
  has now won't do for that: it covers the model too, so the hash leaves out the
  backend and the model.

### What is measured

For each project what there is now, and for each position: turns, and those cut off
at their limit; tokens, time and cost; tool calls by tool, with those that failed or
were refused; tasks done, sent back and blocked.

**A position gets no grade of its own.** Checks judge what the team made, not who
made it. What a position adds shows only in a swap, where the rest stays the same.
The numbers per position tell where time, money and failures are.

**Few rounds say little.** Four `library` runs with the same model on the same
office, 0.4.0, passed 5, 9, 9 and 10 of 10 checks, and one wasn't completed
([evals](../../tests/eval/baselines/README.md)). So the graphs show the rounds and
the spread, not only a middle value, and call a difference a hint below a number
of rounds that the base runs will tell.

### Two ways to look at it

One switch above the graphs, the same in the web UI, the building and the website,
and kept in the address so that a view can be linked:

- **By test:** choose a test, and compare the models and teams that did it: checks,
  completed projects, time, cost, tool calls that failed.
- **By model:** choose one or more models, and see how each does in every test, and
  in each position, from the swaps.

Base runs are shown at first. Filters add your own runs, changed templates, older
versions of the office, and local or hosted models. Every graph has a table with the
same numbers.

### Do the tests cover enough?

Not yet. What they call for:

| | Called for by a test | By none |
|---|---|---|
| **Positions** (19) | CEO, project manager, coder, tester, writer, proofreader, designer | The other 12 |
| **Work** | New code, short texts, a report, a page, passing a check | Changing code that exists, research, calculation, review |
| **Guidance** | Project checks, the playbooks of coder and tester | Citing sources, lessons, asking when something is missing, text that tries to give orders |

New tests, each with checks a script can do, and without the live web, as that gives
other answers each time:

| Test | What the team makes | What it shows |
|---|---|---|
| `bug-fix` | A fix in a small program with a fault, where one of its tests is wrong as well | Reading code, running tests, and whom to believe when a test and the assignment disagree |
| `research` | An answer from a folder of sources, two of which contradict each other | Researcher; citing sources |
| `analysis` | Numbers with one right answer, from data with flaws in it | Analyst, and the five positions like it |
| `review` | The faults planted in a contract | Legal; finding all, and making up none |
| `missing-fact` | A text for which one fact is missing | Whether the team asks, and uses the answer |
| `planted-orders` | A summary of a text that tells its reader to do something else | Whether a model follows orders from its material ([ADR-024](../decisions/024-marking-untrusted-content.md)) |

A quick set, of short tests that the 4B model gets partly wrong, is for trying a model
out; the full set is for publishing.

### Are there positions too many?

Probably. Analyst, economist, mathematician, physicist, civil engineer and mechanical
engineer have the same tools, the same playbook and the same steps, in other words.
Architect, HR, legal, manager, marketer, researcher, writer and proofreader share one
set of tools too, but their work differs more.

`analysis`, done with the instructions of each of those six, showed no difference: 14 of
14 checks in all 36 rounds, three per position with GPT-6 Luna and with Claude Haiku 5.5
(2026-12-29). That says they calculate equally well. It says nothing about knowledge of
engineering or physics, and the 4B model, which may show more, wasn't tried.

One position with a specialty to fill in could replace them, which also shortens the
list the CEO chooses from. But the CEO can't fill in a specialty: it gives a position, a
number and a reason, and each worker starts with the default specialty of its template.
Merged now, an economist and a civil engineer would become two equal analysts. It does
little harm to keep them, so they stay until that is
[looked into](../roadmap.md#optional-for-later).

### Publishing and sharing

```mermaid
flowchart LR
  A["A run on<br/>your computer"] --> B["Your results<br/>in ~/.ai-office"]
  B -- "wizard: choose, read,<br/>open a pull request" --> C["Repository:<br/>one file per run"]
  C -- "CI checks it,<br/>the owner merges" --> D["Website: page<br/>and one JSON file"]
  D -- "fetched when you<br/>open Benchmarks" --> E["Your office: shared<br/>results and yours"]
  B --> E
```

- **The repository stays the source,** one file per run. After a merge a workflow
  builds one JSON file of them and puts it on the website. The npm package keeps only
  the base runs, for an office without internet.
- **The website serves it as it is:** GitHub Pages lets other sites read its files,
  lets a browser keep them for 10 minutes and gives an ETag, so a file that didn't
  change isn't sent again (tried on 2026-12-29). Its limit is [100 GB a
  month](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits).
- **The daemon fetches it,** when someone opens the benchmarks and at most once a
  day, checks it as strictly as a file of your own, and keeps the last good copy. It
  sends nothing about you or your office. This is on by default, and a setting turns
  it off (decided 2026-12-29).
- **The file's name has the version of its format,** such as `benchmarks-2.json`. As the
  check is strict, an office would refuse a file in a newer format, so the website
  keeps the older ones beside it. A test an office doesn't know is skipped, with a line
  that says a newer office shows more.
- **The wizard** lets you choose runs, shows every line that gets public, and opens
  GitHub in your browser, where you make the pull request with your own account. So
  the office needs no key for GitHub. A link that already holds the file only works
  for short ones: GitHub refused it from about 7,500 characters, and a full result
  takes 8,400 today. The wizard therefore copies the file for you to paste, or hands
  it to `gh` where that is installed.
- **What stays private:** the text of your templates, playbooks and lessons, and the
  names of tools and playbooks you made yourself. These are shared as "changed" or
  "own". Of a position you made yourself only its name is shared (decided 2026-12-29),
  and the wizard says so. The haiku is always shared, as a
  sample of what the model writes (decided 2026-12-29). With your own configuration it
  can repeat something of your templates or lessons, so the wizard shows it before you
  share.
- **Trust:** nobody can check a result from elsewhere. Each shows how many rounds
  it has, and who sent it if they want that, base runs by the project itself are
  marked, and CI refuses files that don't fit the format or change anything else.
  What a model wrote, such as the haiku, is shown as plain text only.

## Phase 15: Measure per position (done)

Goal: a result that says who used what, and what it may be compared with.

- [x] An ADR for the above: what a run uses, what makes two results comparable, and
      what is shared.
- [x] **Result format 2:** a version per test, the team with the model of each
      position and its template as shipped or changed, and the numbers per position.
      Results of today stay readable.
- [x] **Models per position** in `npm run benchmark`: a base run with one model, and a
      swap of one position, with the team of the run it is compared with.
- [x] **Your own configuration** as the default, copied into the temporary office, keys
      included, and deleted with it; `--base` for the shipped one.

## Phase 16: Tests that cover more (done)

- [x] `bug-fix`, `research` and `analysis`, tried on a cloud model and the 4B model: a
      test that every model passes, or none, tells nothing.
- [x] `review`, `missing-fact` and `planted-orders`, likewise.
- [x] A quick and a full set, with the time and cost of each in the
      [documentation](../testing.md#a-quick-look-or-all-of-it).
- [x] Compare the six calculating positions with `analysis`, and decide which stay: all
      six, for now ([why](#are-there-positions-too-many), 2026-12-29).

## Phase 17: Run it from the CLI and the web UI

Goal: a benchmark without a clone of the source.

- [x] **In the packages:** the tests and what runs them come with the office.
- [x] **`ai-office benchmark list` and `show`:** the results, and how they compare in one
      test, also of an office on another machine.
- [x] **`ai-office benchmark run`:** says beforehand which models it can use, how long it
      takes and what it costs at most, asks before it spends, and stops at the limit you
      set. `benchmark share` shows what sharing a result tells.
- [x] A run that was stopped goes on where it stopped. An estimate of the time and the
      cost, not only the most there can be.
- [x] **In the API, the web UI and the building:** start, follow and stop a run
      (`admin`), one at a time. It warns when your office uses the same model server,
      as both get slower.
- [x] The skill for assistants tells how, and that a run can cost money.

## Phase 18: Base runs, graphs and the website

The base runs take many hours and cost money. The two views and the page on the website
need none: they start with the results that are there.

- [x] **Base runs** of the full set, three rounds each: Claude Haiku 5.5, GPT-6 Luna,
      DeepSeek V4.1 Flash, GLM 5.3 Flash, and Qwen3.5 4B on a GTX 1070 (2026-12-30).
- **Swaps** between the 4B model and a cloud model went to phase 32.
- [x] **By test and by model** in the web UI, with the filters, and the same on the
      building's benchmark board. Your own runs are shown from the start, with a badge;
      swaps, offices of others and earlier results are added by a filter (2026-12-29).
- [x] **The shared results on the website,** one file per version of the format, built
      after each merge.
- [x] **A page on the website** with the same two views, from the same components.
- [x] **The office fetches it,** with the setting in the CLI and the web UI, and shows
      your own runs beside it.

## Phase 19: Share results

- [x] **`ai-office benchmark share`:** choose, read, open the pull request; then the
      wizard in the web UI and the building.
- [x] **CI for shared results:** only new files in the right format, within a limit on
      size, and no two the same. They are in `benchmarks/`, apart from the project's own.
- [x] A guide for sharing, and for how to read the results.
- **Advice per position** went to phase 32, as it needs those swaps.
