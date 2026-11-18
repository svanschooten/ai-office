# 036 · LLM error handling and retries

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 3 · Worker cycles | P1 | Reliability | S | Retry logic duplicated and string-based |

## Problem

- The retry loop is copied twice in `worker/instance.ts` (fallow clone group 8). It decides whether to retry by matching strings in the error message (`'500'`, `'rate limit'`, `'timeout'`), retries only 3 times with a fixed delay, and ignores `Retry-After`.
- `ProjectManager.generateAnalysis` has its own third retry loop.
- Structured-output failures (invalid JSON from local models) are retried the same way as network errors.

## Goal

One classified error-handling policy for every model call.

## Tasks

- [ ] Classify errors into `rate_limited` (follow `Retry-After` and feed the limiter), `transient` (5xx, network, timeout: exponential backoff with jitter), `invalid_output` (re-prompt with the validation error, at most twice) and `fatal` (auth, model not found, context too long: no retry, fail the turn with a clear message).
- [ ] Put this in one `callModel()` wrapper used by the turn runner and the CEO/PM analysis. Remove the copies.
- [ ] Fatal backend errors pause the affected workers and post one inbox notice per backend, not one per worker.

## Acceptance criteria

- A fake backend returning 429 with `Retry-After: 2` is retried after at least 2 seconds and the limiter is updated.
- An invalid API key produces one clear inbox notice and no retry storm.

## Related

- Depends on: [030](030-turn-runner-and-message-leasing.md), [031](031-scheduler-and-backend-limiter.md)
