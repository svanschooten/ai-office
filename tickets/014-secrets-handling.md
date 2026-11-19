# 014 · Secrets handling

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 1 · Security | P0 | Security | S | S3 (secret exposure) |

## Problem

- `GET /office/backends` and `GET /office/backends/:id` return `api_key` in plain text (`Office.listBackends`).
- `ai-office status` calls `listBackends` just to check that the daemon is up, so it fetches keys every time.
- API keys live in plain text in `backends.yaml`.
- The worker tool wrapper logs every tool's full arguments (`Logger.info(... { args })`), and errors are logged with all their properties. Both can contain secrets or large file contents.

## Goal

Secrets never leave the daemon process and never appear in logs.

## Tasks

- [x] Backend response objects return `has_api_key: boolean`, never the key.
- [x] Support `api_key_env: OPENAI_API_KEY` in `backends.yaml`, and make it the documented default. Keep a literal `api_key` for backward compatibility with a warning in `doctor`.
- [x] Write `backends.yaml` and the credentials file with `0600` permissions. (There is no credentials file yet; `backends.yaml` is covered.)
- [x] Logger redaction: known keys (`api_key`, `authorization`, `token`, `password`) and long values are truncated or hashed. Tool arguments are logged at `debug` level, truncated.
- [x] `ai-office status` uses `GET /health` ([015](015-network-lockdown.md)).

## Acceptance criteria

- No API response contains a configured key (checked by a test).
- Log output for a tool call with a 1 MB argument is shorter than 2 KB.

## Related

- Related: [015](015-network-lockdown.md), [024](024-backend-service.md), [050](050-api-v1-contract.md)
