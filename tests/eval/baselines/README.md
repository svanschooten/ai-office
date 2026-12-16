# Eval baselines

Run files of `npm run eval` (see [docs/testing.md](../../../docs/testing.md#evals)) kept as reference points. Compare a new run with the latest baseline for the same model and settings. A 4B model varies a lot between runs, so a difference of one run is a hint, not a result.

| File                                       | Code                                                                               | Model                                                    | Settings                                         | Result                                                    |
| ------------------------------------------ | ---------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------- |
| `2026-12-10T00-24-11-975Z-qwen3.5-4b.json` | master `9d049ac` (the run file names the local commit `b3e598d`, the same code)    | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 26/27 checks, all 3 projects completed in 15 min, one run |
| `2026-12-16T16-24-15-327Z-qwen3.5-4b.json` | `7810082`: master with checks on hand-in (#208), and the fix of the CEO's analysis | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 26/27 checks, all 3 projects completed in 15 min, one run |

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
