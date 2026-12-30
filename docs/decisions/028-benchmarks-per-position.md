# ADR-028: Benchmarks per Position

[All decisions](../../DESIGN.md)

**Status:** Accepted  
**Date:** 2026-12-29

## Context

A benchmark result had one model for the whole office, one version for all
tests, and totals per project. It couldn't say which position took the time,
the money or the failed tool calls, a new test would have made every older
result incomparable, and nothing told a result of the shipped templates from
one of changed ones. The full plan is in
[the archive](../archive/benchmarks.md), phases 15 to 19.

## Decision

**What a run uses**

- A run is a base run, with one model for every position, or a swap: a base
  run in which one position has another model.
- A swap gets the team of the run it is compared with. The CEO chooses the
  team, so without that two runs differ in more than the model. A result
  therefore says which team each project had, by position and number. The CEO
  still proposes one, and the benchmark corrects it before it approves. Rounds
  of the base run with a team that the swap didn't have are not compared.
- A run uses the user's own configuration, copied into a temporary office and
  deleted with it, keys included. `--base` uses the shipped one.
- The tests keep their own settings: limits, time and the sandbox. Of the
  user's `config.yaml` only the choice of models goes along.

**What makes results comparable**

- Each test has its own version (`TEST_VERSIONS`), raised by any change to it
  that can change a result. Only runs of one version of a test are compared,
  so a new or changed test leaves the results of the others valid.
- A result names the version of the office, and for each position its model,
  whether its template is the shipped one or changed, and a hash of the
  template. The hash leaves out the backend and the model, as those are what
  a benchmark varies.
- Each project has numbers per position: turns, and those cut off at their
  limit; tokens, model time and cost; tool calls by tool, with the failed
  ones; tasks done, sent back and blocked.
- A result has the prices its cost was counted with, as they change and can be
  typed in, and each project has the time it began, as a test can be done
  again later than the rest.
- A project during which the model could no longer be used is no result: it
  ends the run.
- The daemon runs none itself: it starts the CLI's command as a process of its
  own, so there is one runner, and a restart of the daemon doesn't end a run.
  A run writes how far it is in its folder and holds a lock while it is at
  work, and the clients follow it by those, wherever it was started.
- A run that was stopped can go on later, with the options in its folder. It
  needs the same version of the office and the same configuration of every
  position that took part, as one result has one of each.
- A position gets no grade. The checks judge what the team made, not who made
  it. What a position adds shows only in a swap.

**What is shared**

- A file has a `format`. This is 2; a file without one is of the first format
  and is read as one of the second, its one version given to each test. What
  is read is checked strictly, and a file of a format the office doesn't know
  is refused with the reason.
- Shared are the model and its prices, what the user typed in, the version of
  the office, the measurements with their times and the text of the haiku, also
  of a run with the user's own configuration: it is the sample that people judge a model by. Of a changed
  template only that it is changed, and its hash; never its text. A position
  the user made is shared by its name, as the numbers of a position say
  little without it. That is all of it: its text is not, nor the names of
  tools and playbooks the user made. No keys, addresses, folders or computer
  names.
- The user reads the file and opens the pull request. Nothing is sent by
  itself.

**Comparing results yourself** (2026-12-30)

- No model judges the quality of work. The user sees what two models made of the
  same version of a test, and says A, B, equal, or neither is good enough.
- The API names the models only after the verdict, so that no client can show
  them before. Which is A is by chance.
- A run keeps the text files a team made, up to 5 MB per project. The team wrote
  them, so links aren't followed, and a page is shown as pictures, never run.
- Verdicts stay in the office and aren't shared: they are one person's taste.

**How shared results reach an office** (2026-12-29)

- The repository is the source, one file per run. A workflow of `master`
  puts all of them in one file on the website, with the page that shows them,
  made from the web UI's own components.
- The project's own runs are in `packages/core/benchmarks` and come with the
  office. Those of others are in `benchmarks/`, outside the packages and the
  generated documentation, so that sharing one takes a single file. CI checks
  such a pull request apart from the rest: it only adds valid results that
  aren't there yet, of at most 1 MB, and changes nothing else. The owner may
  also correct one or take it away.
- The daemon fetches that file when someone looks at the benchmarks, at most
  once a day, checks it as strictly as any other, and keeps the last good
  copy in `shared-benchmarks.json` in the office's folder. The request
  says nothing about the office. On by default; `benchmarks.shared` switches
  it off and removes the copy.
- The name of the file has its format: `benchmarks-2.json`. The check refuses
  any field it doesn't know, so from 0.6.0 on a new field takes a new format,
  and the file of the old one stays for older offices. A test or a result an
  office doesn't know is left out, and it says how many need a newer one.

## Consequences

- An office of 0.4.1 or older can't read results of the second format, and
  lists them as files it can't read.
- The numbers per position come from the events of an office. The event of a
  finished turn now says when the turn was cut off at its limit.
- Results from before have no numbers per position, and can't get them: the
  events they came from are gone.
