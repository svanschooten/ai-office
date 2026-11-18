# 001 · Dependency refresh and vulnerability fixes

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 0 · Baseline | P0 | Maintenance | S | Health check, dependency audit |

## Problem

- The local `node_modules` is older than `package-lock.json` (for example `@mastra/core` 1.41 is installed but 1.61 is locked). The Dependabot merges were never installed and tested locally.
- `npm audit --omit=dev` reports 16 vulnerabilities: 1 critical (`proxy-addr`), 14 high (`zod` < 4.6.6, `body-parser`, `fast-uri`, `picomatch`, `js-yaml`, `protobufjs`, `sharp` via `@xenova/transformers` and LanceDB, `@modelcontextprotocol/server` via Mastra), 1 moderate.
- `@xenova/transformers` is deprecated; its successor is `@huggingface/transformers`.
- `engines.node` pins Node to exactly `22.22.2`, which is unfriendly for users installing the CLI.

## Goal

A clean install with no high or critical advisories in production dependencies.

## Tasks

- [x] `npm ci`, then run build, lint and tests to establish a baseline on the locked versions.
- [x] `npm audit fix`. Bump `zod` to >= 4.6.6 and `@mastra/core` to the latest 1.x.
- [x] Replace `@xenova/transformers` with `@huggingface/transformers` (same pipeline API), or remove it if [021](021-single-office-database.md) / [046](046-project-wiki-indexing.md) move embeddings elsewhere first.
- [x] Relax `engines.node` to `>=22.12 <23` (or `>=22`) and keep CI on the exact version.
- [x] Add `npm audit --omit=dev --audit-level=high` as a CI step.

## Acceptance criteria

- `npm audit --omit=dev --audit-level=high` exits 0.
- Build, lint and tests pass on a fresh `npm ci`.

## Related

- Blocks: [002](002-test-suite-stability.md), [003](003-lint-and-dead-code.md)
- Related: [021](021-single-office-database.md) (dropping LanceDB removes the `sharp` path)
