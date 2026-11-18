# 035 · Context and history management

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 3 · Worker cycles | P1 | Performance / cost | M | M3 |

## Problem

- `getConversationHistory()` returns **every** row, and each call sends the whole history. Cost grows with every turn until the context window overflows.
- All 15 tool schemas are sent on every call (fixed by [011](011-enforce-position-tool-allowlist.md)).
- The prompt prefix changes between calls, so provider-side prompt caching never applies.
- `PositionLimitsSchema.max_context_messages` exists but isn't enforced.

## Goal

The prompt size is bounded and cache-friendly, and important long-term facts are still kept.

## Tasks

- [ ] History is kept per **thread or task**, not one transcript per worker.
- [ ] Context builder: system prompt + tools (stable prefix) → rolling summary → last N turns of this thread → new input. N comes from `limits.max_context_messages`.
- [ ] Summarise in the background when a thread exceeds its budget. Use a cheaper model when one is configured.
- [ ] Turn on prompt caching where the backend supports it (Anthropic cache control, OpenAI automatic caching), and record cached tokens in [032](032-usage-tracking-and-budgets.md).
- [ ] Long-term memory: workers can write notes to `.ai-office/notes/<worker>.md`, which is indexed by [046](046-project-wiki-indexing.md), instead of keeping everything in the prompt.

## Acceptance criteria

- The prompt size of turn 100 is within 10% of turn 10 for a scripted long project.
- The cached-token ratio is above 50% on repeated turns with a caching backend.

## Related

- Depends on: [030](030-turn-runner-and-message-leasing.md), [011](011-enforce-position-tool-allowlist.md)
- Related: [032](032-usage-tracking-and-budgets.md), [046](046-project-wiki-indexing.md)
