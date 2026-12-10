# Eval baselines

Run files of `npm run eval` (see [docs/testing.md](../../../docs/testing.md#evals)) kept as reference points. Compare a new run with the latest baseline for the same model and settings. A 4B model varies a lot between runs, so a difference of one run is a hint, not a result.

| File                                       | Code                                                                            | Model                                                    | Settings                                         | Result                                                    |
| ------------------------------------------ | ------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------- |
| `2026-12-10T00-24-11-975Z-qwen3.5-4b.json` | master `9d049ac` (the run file names the local commit `b3e598d`, the same code) | `qwen3.5-4b` in LM Studio, 64k context, 2 parallel slots | `_MINUTES=20`, `_TOKENS=3000000`, sandbox `auto` | 26/27 checks, all 3 projects completed in 15 min, one run |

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
