# 024 · Backend service consolidation

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 2 · Foundation | P1 | Architecture | M | Duplicate backend abstractions |

## Problem

- `BackendRegistry` and `ModelService` handle model discovery, `resolveModelConfig` builds Mastra model configs, and `Office.add/updateBackend` edits the YAML. Each reads `backends.yaml` itself.
- The Mastra model config for non-Ollama backends (`{ provider, id, apiKey, url }`) hasn't been checked against the installed Mastra version. A model ID without a `/` may not resolve.
- `models list` in the CLI reads the config locally, so it doesn't work against a remote daemon.

## Goal

One `BackendService` owns the backend config, model clients, discovery and limits. Everything else asks it.

## Tasks

- [ ] `BackendService` built in the composition root from `OfficeConfig.backends`: `getModel(backendId, modelId)`, `listModels(backendId)`, `test(backendId)`, `limits(backendId)`.
- [ ] Verify and test Mastra model configuration for every backend type (ollama, openai, anthropic, openai-compatible) against the installed `@mastra/core`.
- [ ] Add a `limits` block to each backend (`max_concurrent`, `rpm`, `tpm`, `max_tokens_per_call`), used by [031](031-scheduler-and-backend-limiter.md).
- [ ] Add `pricing` per model (optional), used by [032](032-usage-tracking-and-budgets.md).
- [ ] API: `GET /api/v1/backends`, `GET /api/v1/backends/:id/models`, `POST /api/v1/backends/:id/test`.
- [ ] Remove `resolveModelConfig`, `ModelService` and the YAML editing in `Office`.

## Acceptance criteria

- `backends.yaml` is read in exactly one place.
- `ai-office model list` works against a remote daemon.

## Related

- Depends on: [020](020-composition-root-and-config.md), [014](014-secrets-handling.md)
- Blocks: [031](031-scheduler-and-backend-limiter.md), [032](032-usage-tracking-and-budgets.md)
- Related: [042](042-template-registry-and-hot-reload.md) (hot reload of `backends.yaml`)
