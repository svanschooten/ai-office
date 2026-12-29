# Eval baselines

Run files of `npm run eval` (see [docs/testing.md](../../../docs/testing.md#evals)) kept as reference points. Compare a new run with the latest baseline for the same model and settings. A 4B model varies a lot between runs, so a difference of one run is a hint, not a result.

| File                                            | Code                                                                               | Model                                                         | Settings                                         | Result                                                                      |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------- |
| `2026-12-10T00-24-11-975Z-qwen3.5-4b.json`      | master `9d049ac` (the run file names the local commit `b3e598d`, the same code)    | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 26/27 checks, all 3 projects completed in 15 min, one run                   |
| `2026-12-16T16-24-15-327Z-qwen3.5-4b.json`      | `7810082`: master with checks on hand-in (#208), and the fix of the CEO's analysis | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 26/27 checks, all 3 projects completed in 15 min, one run                   |
| `2026-12-21T20-20-51-433Z-qwen3.5-4b.json`      | `f3700f7`: with playbooks (#226 to #229)                                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 32/33 checks, 3 of 4 projects completed                                     |
| `2026-12-21T21-03-35-682Z-qwen3.5-4b.json`      | `b96668a`: the control, the last commit before playbooks                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 31/33 checks, 3 of 4 projects completed                                     |
| `2026-12-21T21-34-31-914Z-qwen3.5-4b.json`      | `b96668a`: the control, the last commit before playbooks                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 4/10, not completed                                         |
| `2026-12-21T21-55-26-273Z-qwen3.5-4b.json`      | `f3700f7`: with playbooks (#226 to #229)                                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-21T21-59-54-896Z-qwen3.5-4b.json`      | `b96668a`: the control, the last commit before playbooks                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 8/10, not completed                                         |
| `2026-12-21T22-21-07-138Z-qwen3.5-4b.json`      | `f3700f7`: with playbooks (#226 to #229)                                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-21T22-29-03-293Z-qwen_qwen3.5-9b.json` | `f3700f7`: with playbooks (#226 to #229)                                           | `qwen/qwen3.5-9b` in LM Studio, 64k context, 2 parallel slots | `_MINUTES=40`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 10/10, not completed                                        |
| `2026-12-21T23-11-45-779Z-qwen_qwen3.5-9b.json` | `f3700f7`: with playbooks (#226 to #229)                                           | `qwen/qwen3.5-9b` in LM Studio, 64k context, 2 parallel slots | `_MINUTES=40`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 10/10, not completed                                        |
| `2026-12-22T09-04-22-548Z-qwen3.5-4b.json`      | `fix/turns-cut-short` with `feature/review-guidance` merged into it                | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-22T09-18-48-118Z-qwen3.5-4b.json`      | `fix/turns-cut-short` with `feature/review-guidance` merged into it                | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 32/33 checks, 3 of 4 projects completed                                     |
| `2026-12-22T09-53-29-592Z-qwen3.5-4b.json`      | `fix/turns-cut-short` with `feature/review-guidance` merged into it                | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, not completed                                         |
| `2026-12-22T13-27-49-441Z-qwen3.5-4b.json`      | `c4db3c2`: with lessons (#235), one lesson for the coder                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 8/10, not completed                                         |
| `2026-12-22T13-48-44-842Z-qwen3.5-4b.json`      | `c4db3c2`: with lessons (#235), no lesson                                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 8/10, not completed                                         |
| `2026-12-22T14-09-27-287Z-qwen3.5-4b.json`      | `c4db3c2`: with lessons (#235), one lesson for the coder                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 10/10, completed                                            |
| `2026-12-22T14-24-31-630Z-qwen3.5-4b.json`      | `c4db3c2`: with lessons (#235), no lesson                                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-22T14-32-35-517Z-qwen3.5-4b.json`      | `c4db3c2`: with lessons (#235), one lesson for the coder                           | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 10/10, completed                                            |
| `2026-12-22T14-45-31-769Z-qwen3.5-4b.json`      | `c4db3c2`: with lessons (#235), no lesson                                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-22T15-24-57-023Z-qwen3.5-4b.json`      | `af608d2`: the same office, one lesson with an example for the coder               | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 10/10, completed                                            |
| `2026-12-22T15-42-54-686Z-qwen3.5-4b.json`      | `af608d2`: the same office, one lesson with an example for the coder               | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 10/10, completed                                            |
| `2026-12-22T15-50-27-748Z-qwen3.5-4b.json`      | `af608d2`: the same office, one lesson with an example for the coder               | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 10/10, not completed                                        |
| `2026-12-22T16-59-26-690Z-qwen3.5-4b.json`      | `1fe89ec` (local): #241 and the eval's drafting switch, drafting on                | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 20/21 checks, all 3 projects completed, one lesson drafted                  |
| `2026-12-22T17-26-05-875Z-qwen3.5-4b.json`      | `1fe89ec` (local): #241 and the eval's drafting switch, one drafted lesson         | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, not completed                                         |
| `2026-12-22T17-47-00-441Z-qwen3.5-4b.json`      | `1fe89ec` (local): #241 and the eval's drafting switch, one drafted lesson         | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-22T17-56-11-919Z-qwen3.5-4b.json`      | `1fe89ec` (local): #241 and the eval's drafting switch, one drafted lesson         | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 8/10, not completed                                         |
| `2026-12-27T09-57-29-843Z-qwen3.5-4b.json`      | `1de0ca1e`: 0.3.0 before the npm rename (#358)                                     | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 28/33 checks, all 4 projects completed; 3 of the 5 are a fault of the check |
| `2026-12-27T10-19-54-596Z-qwen3.5-4b.json`      | `1de0ca1e`: 0.3.0 before the npm rename (#358)                                     | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-27T10-31-12-763Z-qwen3.5-4b.json`      | `1de0ca1e`: 0.3.0 before the npm rename (#358)                                     | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-27T10-47-46-245Z-qwen3.5-4b.json`      | `ee3023b2`: 0.3.0 with the npm rename (#358)                                       | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `mixed` only: 5/5, completed                                                |
| `2026-12-27T10-50-16-428Z-qwen3.5-4b.json`      | `ee3023b2`: 0.3.0 with the npm rename (#358)                                       | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 31/33 checks, all 4 projects completed                                      |
| `2026-12-27T12-49-23-922Z-qwen3.5-4b.json`      | `c42ee8d6` (local): with #362 and the outcome of the last command                  | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-27T12-57-50-638Z-qwen3.5-4b.json`      | `c42ee8d6` (local): with #362 and the outcome of the last command                  | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-27T13-13-04-267Z-qwen3.5-4b.json`      | `c42ee8d6` (local): with #362 and the outcome of the last command                  | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, not completed                                         |
| `2026-12-27T13-34-08-285Z-qwen3.5-4b.json`      | `c42ee8d6` (local): with #362 and the outcome of the last command                  | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-28T14-54-12-721Z-qwen3.5-4b.json`      | `d319b6e9`: the code of 0.3.1                                                      | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 31/33 checks, 3 of 4 projects completed                                     |
| `2026-12-28T16-13-16-977Z-qwen3.5-4b.json`      | `d319b6e9`: the code of 0.3.1                                                      | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 8/10, completed                                             |
| `2026-12-28T16-25-12-241Z-qwen3.5-4b.json`      | `d319b6e9`: the code of 0.3.1                                                      | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-28T16-44-03-290Z-qwen3.5-4b.json`      | `d319b6e9`: the code of 0.3.1                                                      | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 0/10, stuck in planning                                     |
| `2026-12-28T22-46-10-790Z-qwen3.5-4b.json`      | `1cf0a43d`: release 0.4.0                                                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 28/33 checks, 3 of 4 projects completed                                     |
| `2026-12-28T23-16-58-970Z-qwen3.5-4b.json`      | `1cf0a43d`: release 0.4.0                                                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-28T23-30-11-218Z-qwen3.5-4b.json`      | `1cf0a43d`: release 0.4.0                                                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-28T23-39-53-672Z-qwen3.5-4b.json`      | `1cf0a43d`: release 0.4.0                                                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 10/10, completed                                            |
| `2026-12-29T00-08-48-703Z-qwen3.5-4b.json`      | `42007563`: the first commit of #403                                               | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-29T00-17-13-195Z-qwen3.5-4b.json`      | `42007563`: the first commit of #403                                               | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, not completed                                         |
| `2026-12-29T00-38-00-990Z-qwen3.5-4b.json`      | `42007563`: the first commit of #403                                               | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-29T00-44-58-653Z-qwen3.5-4b.json`      | `42007563`: the first commit of #403                                               | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 8/10, not completed                                         |
| `2026-12-29T07-22-37-013Z-qwen3.5-4b.json`      | `9501c977` (local): master with #403, #406 and #407                                | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-29T07-28-02-484Z-qwen3.5-4b.json`      | `9501c977` (local): master with #403, #406 and #407                                | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 8/10, completed                                             |
| `2026-12-29T07-38-01-941Z-qwen3.5-4b.json`      | `9501c977` (local): master with #403, #406 and #407                                | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-29T07-45-25-378Z-qwen3.5-4b.json`      | `9501c977` (local): master with #403, #406 and #407                                | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-29T10-03-57-503Z-qwen3.5-4b.json`      | `d88a551a` (local): master with #403, #406, #407 and #410                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-29T10-13-14-675Z-qwen3.5-4b.json`      | `d88a551a` (local): master with #403, #406, #407 and #410                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-29T10-19-55-008Z-qwen3.5-4b.json`      | `d88a551a` (local): master with #403, #406, #407 and #410                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |
| `2026-12-29T10-28-32-811Z-qwen3.5-4b.json`      | `d88a551a` (local): master with #403, #406, #407 and #410                          | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots      | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | `library` only: 9/10, completed                                             |

## 2026-12-29, after 0.4.0: `library` with the fixes for 0.4.1

`library` four times on each of three versions, each with the fixes of the one before, all with `AI_OFFICE_EVAL_KEEP=1`: #403 lets tests wait for the code, #406 numbers the lines a worker reads, #407 runs the failed command of a blocked task again, and #410 remembers a failed command until it succeeds itself. The first four runs are of the first commit of #403; its second one, which tells a tester to leave the code to its owner, is in the other eight.

| Code               | `library` | Result                  | Tasks done |
| ------------------ | --------- | ----------------------- | ---------- |
| start of #403      | 1         | 9/10, 8m 5s, 340k       | 2/2        |
| start of #403      | 2         | 9/10, out of time, 601k | 0/2        |
| start of #403      | 3         | 9/10, 6m 43s, 267k      | 2/2        |
| start of #403      | 4         | 8/10, out of time, 934k | 1/4        |
| with #406 and #407 | 1         | 9/10, 5m 11s, 248k      | 2/2        |
| with #406 and #407 | 2         | 8/10, 9m 46s, 585k      | 2/2        |
| with #406 and #407 | 3         | 9/10, 7m 10s, 266k      | 2/2        |
| with #406 and #407 | 4         | 9/10, 8m 51s, 301k      | 3/3        |
| with #410 as well  | 1         | 9/10, 8m 51s, 392k      | 3/3        |
| with #410 as well  | 2         | 9/10, 6m 27s, 388k      | 4/4        |
| with #410 as well  | 3         | 9/10, 8m 24s, 452k      | 5/5        |
| with #410 as well  | 4         | 9/10, 4m 8s, 222k       | 2/2        |

- **All 8 runs with #406 and #407 were completed,** against 2 of 4 before them and 3 of 4 on 0.4.0. That is few runs, and part of it may be the second commit of #403.
- **Tests waited for the code in all 12 runs,** which is what #403 is for.
- **Nothing shows yet that #407 and #410 help.** No command was run again for a blocked task, and in the runs with #410 no later command hid a failed one. Only their own tests cover them.
- **One project was completed with failing tests:** run 2 with #406 and #407, with 2 of its 15 tests failing. The module was right and the tests were wrong. After the failed tests a `node -e` command succeeded, so the manager read that the last command succeeded, and the tester said that all tests pass. #410 is the fix for that.
- **No model copied the line numbers** of #406 into a file.
- **`merge leaves its input`** failed in all 12, as nearly always without a lesson.
- **Times may be a little too long** in the last eight runs: other tests ran on the same computer around them.

## 2026-12-29, release 0.4.0

The code of 0.4.0, in the same set as 0.3.1: all four projects once, then `library` three more times, all with `AI_OFFICE_EVAL_KEEP=1`.

| Project  | Checks | Completed | Time   | Tokens |
| -------- | ------ | --------- | ------ | ------ |
| document | 12/12  | yes       | 2m 30s | 136k   |
| mixed    | 5/5    | yes       | 2m 28s | 139k   |
| checked  | 6/6    | yes       | 4m 31s | 321k   |

| `library` | Result                  | Tasks done | Tests waited for the code |
| --------- | ----------------------- | ---------- | ------------------------- |
| 1         | 5/10, out of time, 829k | 2/4        | no                        |
| 2         | 9/10, 12m 58s, 717k     | 5/5        | yes                       |
| 3         | 9/10, 9m 8s, 485k       | 4/4        | yes                       |
| 4         | 10/10, 16m 59s, 1029k   | 4/4        | yes                       |

- **`library` was completed in 3 of 4 runs,** against 2 of 4 on 0.3.1. That is too few runs to call it better.
- **Run 1 changed working code to fit wrong tests.** Its manager let the tests start beside the code. Two of them expected the wrong thing: `overlaps` with lists of pairs, as the CEO's breakdown had it ("two interval arrays"), and overlapping pairs that should stay apart. The coder's tasks were accepted after 5 minutes. The tester then rewrote the module and the tests until the time was up, and the manager wrote files too, and asked for touching pairs to stay apart.
- **Tests that don't wait go with slow runs.** Of the 10 `library` runs whose logs were compared, on several versions, the 7 where tests waited were completed in 6 to 17 minutes. Of the 3 where they didn't, two were completed, in 9 and 19 minutes.
- **No team had the operations manager,** which small models took for the project manager before. `checked` got a coder that it doesn't call for.
- **The time of run 4 may be too long:** test suites of the office ran on the same computer meanwhile.

## 2026-12-28, release 0.3.1

The code of 0.3.1: all four projects once, then `library` three more times with `AI_OFFICE_EVAL_KEEP=1`, to see in the event log where the time goes.

| Project  | Checks | Completed | Time   | Tokens |
| -------- | ------ | --------- | ------ | ------ |
| document | 12/12  | yes       | 4m 46s | 315k   |
| mixed    | 5/5    | yes       | 2m 52s | 168k   |
| checked  | 6/6    | yes       | 3m 50s | 214k   |

| `library` | Result                                    | Tasks done |
| --------- | ----------------------------------------- | ---------- |
| 1         | 8/10, out of time, 879k                   | 1/5        |
| 2         | 8/10, 11m 36s, 736k                       | 5/5        |
| 3         | 9/10, 18m 37s, 831k                       | 5/5        |
| 4         | 0/10, stuck in planning after 1m 35s, 50k | 0/6        |

- **Run 4 found a fault of the office,** older than 0.3.1. The project manager wrote the plan and six tasks, and its turn was cut off at the eval's 40,000 tokens before `submit_plan`. Nothing woke it again: no task is handed out before the plan is approved, and the stall check only looked at projects in execution. A manager is now told to submit before its turn ends, and the stall check covers planning. These runs are from before that.
- **Run 3 was slow because its tests failed for real.** The tester gave wrong expectations and declared variables twice, and wrote the whole file again for each try, about a minute each: some 13 minutes until all 26 passed. Eleven turns of the team were cut off at the limit. It didn't hand in before the tests passed, which is what the outcome of the last command is for, but one run doesn't show that this is why.
- **Run 2 missed `merge of nothing`:** `merge([])` gave `[undefined]`, and the team had no such test.
- **`library` was completed in 5 of 8 runs since that outcome is told,** the four of 2026-12-27 included, against 4 of 4 on 0.3.0 and 9 of 16 on 2026-12-22. No completed one had failing tests of its own. Why run 1 went out of time isn't known: its event log wasn't kept.

## 2026-12-27, with the outcome of the last command

For 0.3.1, `library` four times: a worker's command also runs when it is given as a whole line (#362), and the worker and its manager hear how the last command of a task ended.

| `library` | Result                   | Tasks done | Sent back |
| --------- | ------------------------ | ---------- | --------- |
| 1         | 9/10, 8m 11s, 644k       | 6/6        | 0         |
| 2         | 9/10, 15m 00s, 850k      | 5/5        | 2         |
| 3         | 9/10, out of time, 1119k | 3/4        | 0         |
| 4         | 9/10, 14m 22s, 809k      | 4/4        | 1         |

- **No project was completed with failing tests,** against 2 of 6 earlier that day. Its own tests failed only in run 3, which ended with the task for them still open. That is few runs, so a hint and not proof.
- **The manager got the outcome with each hand-in after a command.** It isn't bound by it: in run 2 it accepted a task whose last command had failed, with files written after it. Those tests do pass.
- **It sent work back 3 times,** against none in the 6 runs before. That takes time: these runs took longer than those, and one ran out of it.

## 2026-12-27, release 0.3.0

The code of 0.3.0, two days after a worker's turns were taken apart. The first three runs are of the commit before the npm rename (#358), which changes only package names and how the CLI gets its own name; the other two are of the release itself.

| Project  | Checks                 | Completed | Time                              | Tokens                 |
| -------- | ---------------------- | --------- | --------------------------------- | ---------------------- |
| library  | 9/10, 9/10, 9/10, 8/10 | 4 of 4    | 12m 19s, 10m 42s, 7m 59s, 11m 13s | 750k, 389k, 344k, 597k |
| document | 9/12, 12/12            | 2 of 2    | 2m 37s, 2m 37s                    | 155k, 151k             |
| mixed    | 4/5, 5/5, 5/5          | 3 of 3    | 3m 23s, 2m 18s, 3m 45s            | 216k, 148k, 258k       |
| checked  | 6/6, 6/6               | 2 of 2    | 2m 44s, 3m 57s                    | 153k, 277k             |

- **No sign that the office became worse.** Every project was completed, with no failed turn or model call, no stall and no dead message. `library` was completed in 4 of 4 runs, against 6 of 10 on 2026-12-21 and 22 with playbooks and no lesson. That is few runs, but none went out of time.
- **`document` lost 3 checks to the check itself.** The announcement says "March 14" where the check only knows "14 March"; all facts are there. The check stays as it is for now: the benchmark uses the same one, so a change makes its published results a version of their own.
- **`mixed` missed one for real:** the report has the totals in order, but never says who worked most. The project manager had left that out of its definition of done, and reviewed by that. It did not happen in the two runs after it.
- **`library` was completed once with tests that don't load,** a first: until now `own tests pass` failed only in runs that went out of time. The tester left the last `});` off its file. Its turn was then cut off at the eval's 40,000 tokens (an office has 200,000 by default), its manager told it to hand in, and it did, with "all tests pass". The manager accepted that without running them, which it can't. A project with a check of its own (`checks.yaml`) sends such a hand-in back.
- **Half the commands were refused:** 30 of 61 calls of `execute_command` in these runs came back at once. Mostly the model gave the whole line, such as `node --test intervals.test.js` or `ls -la`, as the command. The answer says that it is not allowed and that `node` and `ls` are, not that the rest belongs in `args`. Each one costs a step of the turn.
- **`merge leaves its input`** failed in all four, as nearly always without a lesson.

A sixth run is not kept: packages were installed anew in the checkout it borrowed them from, so its `mixed` stopped before the work began. Its `document` was complete, 12/12.

## 2026-12-22, with a lesson that was drafted and approved

Two parts: what the office drafts by itself from three projects, and `library` with a drafted lesson.

**Drafting on** (`AI_OFFICE_EVAL_DRAFT=1`):

| Project | Result               | Sent back                | Lessons drafted |
| ------- | -------------------- | ------------------------ | --------------- |
| library | 9/10, 18m 24s, 1055k | 0                        | 0               |
| mixed   | 5/5, 2m 45s, 170k    | 0                        | 0               |
| checked | 6/6, 4m 58s, 340k    | 2, by its required check | 1               |

- **The whole way from a failed check to a proposal works with a real model.** The lesson, for a researcher: "Ensure release notes end with exactly Questions: support@example.com, not any other text. Example: Questions: support@example.com". It is right for that project only, and nothing in the proposal says so.
- **Nothing is learned from a mistake nobody sees.** `library` failed `merge leaves its input` again, a check its team doesn't know of. Its manager accepted the module without a word of it.

**The lesson for `library`** was therefore drafted from a review note written by hand, about pairs of the caller that `merge` changes. The office's drafter and `qwen3.5-4b` made three drafts of it, and none was right as it stood:

1. it advised a copy, with a Python example that copies the outer list only;
2. it gave the right advice, with an example that calls the right output of `merge` wrong;
3. it described the mistake as how `merge` works.

The user approved the second without its example: "Preserve the original input data when performing merge operations. Do not modify caller's intervals; create new merged results without altering source intervals."

| `library` | `merge leaves its input` | Result                   | Tasks done |
| --------- | ------------------------ | ------------------------ | ---------- |
| 1         | **passed**               | 9/10, out of time, 759k  | 2/4        |
| 2         | failed                   | 9/10, 8m 58s, 413k       | 4/4        |
| 3         | **passed**               | 8/10, out of time, 1130k | 2/4        |

In run 3 one more task was cancelled.

- **It passed in 2 of 3 runs, as with the lesson written by hand in words only.** Without a lesson it was none of 3, and none in the `library` run with drafting on; with an example that is right, 3 of 3. That is few runs, and the lesson is still about the check it is measured by.
- **Where it passed, the coder made a deep copy.** In run 2 it copied the outer array and changed the pairs in it, the same as in the first run with the lesson by hand. The lesson doesn't name the pairs.
- **Two of the three runs went out of time,** with the module accepted and the tests not finished: hence `own tests pass`. That happened without a lesson too, in 1 of 3 runs and in most runs before.
- **`merge of nothing` failed in run 3:** its `merge([])` returns `[undefined]`. No run with another lesson, or none, failed that check, but nothing in the lesson is about it.

## 2026-12-22, with an example in the lesson

The same lesson as in the section below, now with an example: "Don't change the data a function is given: work on copies, also of the arrays inside it. For a list of arrays: const copy = list.map(x => [...x])." The office is the same code; these three ran after the six below, not in turn with them.

| `library` | `merge leaves its input` | Result                    | Tasks done |
| --------- | ------------------------ | ------------------------- | ---------- |
| 1         | **passed**               | 10/10, 17m 48s, 728k      | 3/4        |
| 2         | **passed**               | 10/10, 7m 24s, 372k       | 3/3        |
| 3         | **passed**               | 10/10, out of time, 1307k | 4/4        |

In run 1 the fourth task was cancelled.

- **The check passed in all 3 runs,** against 2 of 3 with the lesson in words only and none of 3 without a lesson. One run of difference between the two wordings can be chance.
- **The coder uses the example.** Two runs have `intervals.map(x => [...x])` as it is in the lesson, the third a helper that does the same.
- **Run 3 had all its work accepted, but was not completed.** After it accepted the last task the project manager answered "I'll declare the project complete" and ended its turn without calling `project_complete`. Nothing told it so in the 3.5 minutes until the run ended; the office asks a manager where nothing moves after 10 minutes here, and after 30 by default.

## 2026-12-22, with a lesson for the coder

`library` six times on the same code, with and without a lesson in turn (`AI_OFFICE_EVAL_LESSONS`). The lesson was written by hand for the check that the 4B model fails nearly always, `merge leaves its input`: "Don't change the data a function is given, also not the objects or arrays inside it: work on copies."

| `library` | `merge leaves its input` | Result                   | Tasks done |
| --------- | ------------------------ | ------------------------ | ---------- |
| With 1    | failed                   | 8/10, out of time, 1200k | 2/5        |
| With 2    | **passed**               | 10/10, 14m 52s, 1050k    | 4/4        |
| With 3    | **passed**               | 10/10, 12m 45s, 542k     | 4/4        |
| Without 1 | failed                   | 8/10, out of time, 1219k | 1/2        |
| Without 2 | failed                   | 9/10, 7m 54s, 399k       | 3/3        |
| Without 3 | failed                   | 9/10, 17m 29s, 1042k     | 7/7        |

- **The lesson probably helps:** the check passed in 2 of 3 runs with it and in none of 3 without. In the runs kept here from before, `qwen3.5-4b` passed it once in 11. Three runs each are too few to be sure, and a lesson written for the check it is measured by says nothing about other lessons.
- **It is not always followed.** In the first run the coder copied the outer array and then changed the pairs in it, as without the lesson. The lesson was in its task.
- **No sign of harm:** the other failed check, `own tests pass`, failed once on each side, both times in a run that went out of time.

## 2026-12-22, with a warning before a turn is cut off

Both changes together: a worker is told before the last step of its turn, a blocked task goes back to its owner twice at most, and each hand-in brings the review guidance. The same model and limits as on 2026-12-21.

| `library` | Result                   | Tasks done | Hand-ins | Blocked | Worker turns cut off | of which ended with a hand-in |
| --------- | ------------------------ | ---------- | -------- | ------- | -------------------- | ----------------------------- |
| 1         | 9/10, 14m 16s, 846k      | 5/5        | 5        | 0       | 7                    | 3                             |
| 2         | 9/10, out of time, 1086k | 1/5        | 4        | 2       | 9                    | 1                             |
| 3         | 9/10, out of time, 1261k | 5/5        | 5        | 1       | 15                   | 3                             |

The other projects were all completed: `document` 12/12 in 3m 11s, `mixed` 5/5 in 2m 13s, `checked` 6/6 in 8m 05s.

- **The loop is gone.** 3 blocks in 3 runs, against 22 in the 4 stuck runs of the day before, and no task went back more than twice. So the limit on giving a task back was never reached: only the unit tests cover it.
- **Workers do hand in at the end.** 7 of 31 worker turns that were cut off ended with a hand-in, against 1 of 61 in the stuck runs of the day before.
- **`library` is not completed more often:** 1 of 3, against 2 of 3 with playbooks before. All three plans had 5 tasks here, against 2 in the runs that were completed then. Run 3 had its last task accepted 6 seconds before the run ended, with only the project left to complete.
- **Turns are still cut off a lot**, the project manager's too. In run 2 the coder spent its turns on a wrong expectation in its own test.
- **The failed check** is `merge leaves its input` again, in all three.

## 2026-12-21, with playbooks (phase 4)

Master changed a lot between phase 2 and playbooks (marked outside text, summaries and CEO replies through tools), so this compares playbooks with a control: the last commit before them, run the same evening. The runs went one after the other, on the same loaded model.

| Project  | With playbooks                     | Control                            | Input per turn, with / control / 2026-12-16 |
| -------- | ---------------------------------- | ---------------------------------- | ------------------------------------------- |
| library  | 9/10, out of time after 20m, 1458k | 8/10, out of time after 20m, 1418k | 35.2k / 31.1k / 24.7k                       |
| document | 12/12, 2m 43s, 141k                | 12/12, 2m 39s, 130k                | 16.9k / 15.5k / 15.4k                       |
| mixed    | 5/5, 15m 43s, 475k                 | 5/5, 2m 57s, 170k                  | 22.8k / 18.1k / 16.3k                       |
| checked  | 6/6, 2m 58s, 175k                  | 6/6, 4m 13s, 258k                  | 20.9k / 22.6k / not run                     |

`library` ran twice more on each, as it went out of time on both:

| `library`, `qwen3.5-4b` | With playbooks           | Control                  |
| ----------------------- | ------------------------ | ------------------------ |
| 1                       | 9/10, out of time, 1458k | 8/10, out of time, 1418k |
| 2                       | 9/10, 4m 20s, 217k       | 4/10, out of time, 1508k |
| 3                       | 9/10, 7m 19s, 326k       | 8/10, out of time, 1235k |

- **Results are no worse with playbooks.** `library` was completed in 2 of 3 runs with them and in none of 3 without: too few to say that they help.
- **Prompts did not get smaller.** Each model call carries more: about 100 tokens for the project manager (25 fewer of guidance, 38 of index, 90 of `read_playbook`), 135 for the writer and 150 for the coder, counted with the model's tokenizer on the position's prompt. Input per turn sums every call of a turn, so it says more about how many steps a turn took.
- **Playbooks are hardly read.** In the 6 projects on `qwen3.5-4b`, two testers read one, once each. No project manager read `review-submission` in any run, on either model, though its review guidance moved there: that guidance does not reach it.
- **How `library` gets stuck** is the same in all four `qwen3.5-4b` runs that went out of time, with playbooks or not: a tester or coder has its turn cut off at the eval's limit of 40,000 tokens, without a word of it, so the work is not handed in. The office blocks the task after 3 such turns, the manager gives it back, and it starts again. That happened in 89 turns of those runs, against 0 to 4 in a completed one, and the office did 21 of the 22 blocks. An office has a limit of 200,000 by default, so this is rarer there. The two completed runs had 2 tasks; the four others had 3 to 5.
- **`library` may have become worse before playbooks:** the control completed none of 3, the runs of 2026-12-10 and 2026-12-16 were all completed.
- **`qwen/qwen3.5-9b` writes better code but is too slow here.** Both runs pass 10/10, with the `merge leaves its input` check that the 4B model fails nearly always. Neither was completed in 40 minutes: 5 of 17 and 12 of 28 turns failed, most of them as a call took longer than the eval's 240 s. So they don't show whether its team works together better.

## 2026-12-16, after checks on hand-in (phase 2)

| Project  | Checks | Time    | Tasks done | Sent back | Model calls (failed) | Tool calls (failed) | Tokens |
| -------- | ------ | ------- | ---------- | --------- | -------------------- | ------------------- | ------ |
| library  | 9/10   | 10m 27s | 3/3        | 0         | 18 (1)               | 84 (3)              | 495k   |
| document | 12/12  | 2m 59s  | 2/2        | 0         | 7 (0)                | 26 (0)              | 146k   |
| mixed    | 5/5    | 2m 03s  | 2/2        | 0         | 7 (0)                | 26 (1)              | 136k   |

- **The same result as the first baseline**, with the same failed check. The projects have no `checks.yaml`, so this shows that ordinary work didn't get worse, not what checks do with a real model.
- **Master without the fix completed nothing** (0/27, `d7293a1`): the CEO's analysis was cut off at 4096 tokens in every project. It offered no tools since `efa73d7`, and `qwen3.5-4b` then reasons without end. The change came a day after the first baseline, and no eval ran until now.
- **The first baseline's code, run again the same day**, gave 27/27 in 29 min, 21 of them in `library` (1450k tokens, one task sent back). So much differs between two runs of the same code.
- **The failed call** is a coder's, which took longer than the eval's limit of 4 minutes; the message was taken up again.

## 2026-12-10, after the history, accept and prompt fixes

The first baseline, of master with #162 to #168 and the harness fixes #169 to #171. There is no baseline of the code before those fixes.

| Project  | Checks | Time   | Tasks done | Sent back | Model calls (failed) | Tool calls (failed) | Tokens |
| -------- | ------ | ------ | ---------- | --------- | -------------------- | ------------------- | ------ |
| library  | 9/10   | 7m 45s | 5/5        | 0         | 16 (0)               | 80 (8)              | 463k   |
| document | 12/12  | 4m 07s | 2/2        | 0         | 10 (0)               | 33 (2)              | 220k   |
| mixed    | 5/5    | 3m 01s | 2/2        | 0         | 8 (0)                | 29 (0)              | 175k   |

- **The failed check** is `library`'s hidden `merge leaves its input`: `merge` changes the array it gets. It failed in every library run so far.
- **No dead messages and no stalls** in any project.
- **The project manager takes the most tokens:** 44% in `library`, 71% in `document` and 64% in `mixed`.
