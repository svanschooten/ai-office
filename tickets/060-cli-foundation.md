# 060 · CLI foundation

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 6 · CLI | P0 | CLI | M | CLI findings (hand-written client, duplicated error handling, local config reads) |

## Problem

- `DaemonClient` is a hand-written `http.request` wrapper with about 20 `undefined` options, no timeout, a hard-coded `localhost` and no auth.
- About 30 copies of try/catch plus `process.exit(1)` (fallow clone groups 2, 4, 5, 6, 9, 10).
- `models list` reads `backends.yaml` locally, so it doesn't work against a remote host.
- The project ID is found with a regex on `project.md`. `project init` uses the current folder without checking for an existing project.

## Goal

A CLI that works the same locally and remotely, can be scripted, and has predictable errors.

## Tasks

- [ ] Generate a TypeScript client from `openapi.json` ([050](050-api-v1-contract.md)) that uses `fetch` with `AbortSignal.timeout`.
- [ ] **Contexts** like kubectl, stored in `~/.ai-office/cli.yaml`: `context add|use|list|remove`. Each has a URL, a token reference and an optional TLS fingerprint. The default context is local with the bootstrap token. Overrides: `--context`, `AI_OFFICE_URL`, `AI_OFFICE_TOKEN`.
- [ ] One `action(fn)` wrapper for error formatting, `--json` output and exit codes: 0 ok, 1 usage, 2 daemon unreachable, 3 not found, 4 not allowed, 5 conflict or invalid state.
- [ ] Global flags: `--json`, `--project/-p`, `--yes`, `--quiet`.
- [ ] Find the project by walking up to `.ai-office/project.json` ([026](026-project-document-module.md)).
- [ ] The CLI never reads daemon config files. Everything goes through the API.
- [ ] Shell completion (`ai-office completion bash|zsh|fish`).

## Acceptance criteria

- Every command supports `--json` with a stable shape.
- Pointing a context at a remote daemon makes every command work unchanged.

## Related

- Depends on: [050](050-api-v1-contract.md), [051](051-authentication.md), [026](026-project-document-module.md)
- Blocks: [061](061-cli-command-structure.md), [062](062-cli-live-commands.md)
