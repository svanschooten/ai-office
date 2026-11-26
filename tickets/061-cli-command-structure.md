# 061 · CLI command structure

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 6 · CLI | P0 | CLI | M | `approve` guessing IDs, `worker list` stub, docs drift |

## Problem

- `approve` guesses team or project IDs and, on **any** error, approves `team-<id>`.
- `worker list` is a stub even though `GET /workers` exists.
- `log`, `position list`, `worker show/terminate` and `team list` are marked done in `TODO.md` but don't exist.
- `inbox dismiss` and a top-level `dismiss` duplicate each other, and top-level commands are inconsistent.

## Goal

A consistent `ai-office <noun> <verb>` command set covering the MVP, with a few top-level shortcuts.

## Commands

| Noun | Verbs |
|---|---|
| `office` | `start`, `stop`, `status`, `logs [-f]`, `watch`, `doctor`, `service install` |
| `project` | `create`, `list`, `show`, `status`, `pause`, `resume`, `re-evaluate`, `archive`, `delete`, `budget` |
| `approve` / `reject` | `team [--pm-template …] [--set …] [--budget …]`, `plan`, `staff` |
| `worker` | `list`, `show`, `chat`, `pause`, `resume`, `reload`, `terminate` |
| `message` | `send <to> <text|-->`, `list [--to --from --project]`, `show`, `reply` |
| `inbox` | `list`, `show`, `reply`, `dismiss` |
| `board` | `show [project]` (tasks plus per-worker queues) |
| `task` | `list`, `show` (read-only for the user in the MVP, except `cancel`) |
| `position` | `list`, `show`, `validate`, `new` |
| `backend` / `model` | `list`, `add`, `update`, `test`, `limits`, `resume`, `usage` / `list` |
| `token` / `context` | `create`, `list`, `revoke` / `add`, `use`, `list`, `remove` |
| `events` | `list`, `export`, `verify` |
| other | `completion` ([060](060-cli-foundation.md)), `tls fingerprint` ([053](053-https-and-remote-mode.md)) |

Top-level shortcuts: `start`, `stop`, `status`, `inbox`, `approve`, `reject`.

`office logs` and `office watch` come with [062](062-cli-live-commands.md), `office service install` with [063](063-daemon-lifecycle.md). `project budget`, `approve staff`, `backend update`, `backend resume`, `completion` and `tls` were added to the table: other features and the daemon's own notices depend on them.

## Tasks

- [x] Implement the table above on the generated client.
- [ ] `approve` and `reject` take an explicit subject (`team`/`plan`), show a summary of what's being approved, and ask for confirmation in a TTY unless `--yes` (using `inquirer`). *Done except `inquirer`: the prompt is still the built-in one.*
- [x] Destructive commands (`delete`, `terminate`, `token revoke`) always confirm unless `--yes`.
- [x] Remove the duplicate and legacy commands. Keep `project init` as a hidden alias of `create` for one release.
- [x] Inline help with examples for every command.

## Acceptance criteria

- No command guesses or silently falls back to another operation.
- `ai-office --help` lists exactly the commands in this ticket.

## Related

- Depends on: [060](060-cli-foundation.md), [043](043-team-approval-overrides.md)
- Related: [062](062-cli-live-commands.md), [072](072-documentation-refresh.md)
