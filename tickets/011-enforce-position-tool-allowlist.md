# 011 · Enforce position tool allowlists

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 1 · Security | P0 | Security | S | S1, S2 |

## Problem

- `WorkerInstance.initialize()` (`src/worker/instance.ts:122-196`) gives **every** worker all 15 tools, including `execute_code`, `execute_command` and `web_browse`, whatever `tools.allowed` in the position YAML says.
- `execute_code` gets a hard-coded module list, and `allowed_executables` is ignored.
- The schema's tool names (`ask_user`) don't match the runtime tool IDs (`user_question`), and some runtime tools (`respond`, `notify_worker`, `submit_plan`) aren't in the schema at all.

## Goal

A worker only ever receives the tools its position allows, and a typo in a template fails loudly.

## Tasks

- [x] Add a `ToolRegistry`: one map from tool ID to factory `(ctx: ToolContext) => Tool`, with metadata (category, risk level, whether it is always granted).
- [x] Reconcile the names: one list of tool IDs, shared by the Zod schema and the registry, so a test can check they match.
- [x] Always-granted communication tools (`respond`, `notify_worker`) stay implicit. Everything else must be listed in `tools.allowed`.
- [x] Building the tools fails the spawn if a position lists an unknown tool.
- [x] Pass the per-tool config (`execute_command.allowed_commands`, timeouts) through `ToolContext`.
- [x] Send only the allowed tool schemas to the model (this also saves tokens, see [035](035-context-and-history-management.md)).

## Acceptance criteria

- A `writer` worker has no `execute_command` or `execute_code` tool.
- A position listing an unknown tool fails `position validate` and the spawn.
- A test asserts that the schema's tool list matches the registry.

## Related

- Blocks: [012](012-isolated-execution-runner.md), [040](040-project-manager-role.md) (PM tools are granted by role)
- Related: [042](042-template-registry-and-hot-reload.md)

## Review follow-ups (PR #59)

- [x] Planning briefs match the tools: every team gets one plan owner (a position with `manage_project_doc` + `submit_plan`; a `project-manager` is added when the proposal has none). Only the owner is told to write and submit the plan; the others send their input to the owner (`src/orchestration/ceo/planning.ts`).
- [x] `execute_code` honours its settings: `allowed_modules` (new, default `path, util, os, crypto`) is passed through, and `allowed_executables` may only list runtimes the tool can run (`node`). Anything else fails validation and the spawn. Real multi-language execution stays with [012](012-isolated-execution-runner.md).
- [x] Positions that read files also get `list_files` and `search_wiki`; the researcher prompt no longer points at `manage_project_doc`.
- [x] `ai-office position validate [paths...]` validates templates (schema, tool allowlist, tool settings); invalid templates are logged instead of skipped silently.
- [x] Tool IDs are resolved once per spawn (`validatePositionTools` → `buildTools`).
- [x] Checked: stored conversation history is plain text, so the `user_question` → `ask_user` rename doesn't break replays.

## Breaking changes

- `generate_image` and `generate_video` are no longer valid in `tools.allowed` (they were never implemented). Templates listing them fail validation.
- `execute_code.allowed_executables` only accepts `node`. Shipped positions are updated; custom templates listing `python`, `gcc`, etc. must drop them until 012.
