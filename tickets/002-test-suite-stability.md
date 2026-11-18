# 002 · Test suite stability

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 0 · Baseline | P0 | Testing | S | Health check |

## Problem

- All 212 tests pass, but vitest exits with code 1 because of 2 unhandled rejections: a LanceDB write conflict (`Delete transaction is incompatible with concurrent transaction Overwrite`) coming from `tests/orchestration/ceo/validation.test.ts`. The sync engine and vector store are not shut down between tests. CI can fail at random.
- `tests/orchestration/ceo/dismiss.test.ts` creates `test-dismiss.db*` in the repository root, and that path isn't gitignored.
- `test_full.sh --clean` does nothing: `rm -rf "$HOME/.ai-office/*"` quotes the glob, so it never expands.

## Goal

A deterministic test run that exits 0 and leaves the working tree clean.

## Tasks

- [x] Stop project engines (`SyncEngine.stop()`, vector store close) in test teardown. Add an `Office.close()` that stops all engines and closes databases.
- [x] Write all test databases to a temp directory (`fs.mkdtempSync(os.tmpdir())`), never the repo root.
- [x] Fix `test_full.sh` (`rm -rf "$HOME/.ai-office/"*`), or replace it with the e2e suite from [070](070-e2e-tests-with-fake-backend.md).
- [x] Set `dangerouslyIgnoreUnhandledErrors: false` explicitly and fail CI on unhandled errors.

## Acceptance criteria

- `npx vitest run` exits 0 ten times in a row.
- `git status` is clean after a test run.

## Related

- Depends on: [001](001-dependency-refresh.md)
- Related: [070](070-e2e-tests-with-fake-backend.md), [021](021-single-office-database.md)
