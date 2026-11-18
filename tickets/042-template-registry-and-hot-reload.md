# 042 · Template registry and hot reload

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 4 · Teams & projects | P1 | Configuration | M | ADR-016 (templates), TODO "configuration hot-reload", template variable defaults ignored |

## Problem

- Positions are read from disk on every use (`listAvailablePositions`, `loadPositionConfig`), from one folder only.
- Changes are picked up by accident (positions are re-read on each use) and without validation. A half-saved file can break analysis.
- **Bug:** template variable defaults are never applied. The spawner passes `options.variables`, which the CEO never sets, so `{{specialization}}` renders as an empty string in every worker's system prompt.
- `backends.yaml` and `config.yaml` changes need a daemon restart.

## Goal

Adding a worker template means adding one file, which is picked up live and validated. Running workers stay stable.

## Tasks

- [ ] A `TemplateRegistry` with lookup order: built-in (package `positions/`) < user (`~/.ai-office/positions/`) < project (`<project>/.ai-office/positions/`). A template with the same `id` at a higher level overrides the lower one.
- [ ] Watch each folder itself (not a glob, see [046](046-project-wiki-indexing.md)), filter for `.yaml`/`.yml` and debounce. On change: parse and validate. If valid, swap it in with a version (content hash) and emit `position.updated`. If invalid, keep the previous version, log the error and post an inbox notice.
- [ ] Apply variable defaults: render with `{ ...defaults(position.variables), ...overrides, name, id, team, project }`. Warn about unknown `{{vars}}` when validating.
- [ ] Workers save the template version they were hired with. `ai-office worker reload <name>` moves them to the latest version at their next turn.
- [ ] Hot reload of `backends.yaml` and `config.yaml` with the same watch-validate-swap mechanism (limits apply immediately; bind address and port need a restart).
- [ ] `ai-office position list|show|validate <file>|new <id> --from <template>`.
- [ ] Custom templates uploaded through the API (`POST /api/v1/positions`, admin scope) are written to the user folder after validation.

## Acceptance criteria

- Dropping a new valid YAML file into `~/.ai-office/positions/` makes it appear in `position list` within 2 seconds, with no restart.
- Saving an invalid file keeps the old version and shows the validation error in the inbox.
- A rendered coder prompt contains `general` for `{{specialization}}` by default.

## Related

- Depends on: [020](020-composition-root-and-config.md), [011](011-enforce-position-tool-allowlist.md)
- Blocks: [043](043-team-approval-overrides.md)
- Related: [024](024-backend-service.md), [045](045-message-templates.md), ADR-016
