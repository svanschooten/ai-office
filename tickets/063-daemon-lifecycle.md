# 063 · Daemon lifecycle and operations

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 6 · CLI | P1 | Operations | M | `start` without readiness check, no log rotation |

## Problem

- `ai-office start` runs `node` from `PATH` (not `process.execPath`), detaches and returns immediately. Startup errors go unnoticed.
- Logs go to stdout and are redirected to `~/.ai-office/log/log.txt` with no rotation. `logging.retention_days` and `log_directory` are not used.
- `doctor` only lists backends and lists projects.
- There is no way to run the daemon as a service on a host.

## Goal

Starting, stopping, diagnosing and hosting the daemon is reliable and observable.

## Tasks

- [x] `start`: use `process.execPath`, wait for `/health` (with a timeout) and print the URL and context. On failure, print the last log lines and exit non-zero. `--foreground` for containers and systemd.
- [ ] Structured logging with `pino`: child loggers per worker, project and turn, file output with rotation (`retention_days`), and redaction ([014](014-secrets-handling.md)). *Done except `pino`: the built-in logger does this.*
- [x] `doctor` checks: config validity, each backend's connectivity and model, an available execution runner ([012](012-isolated-execution-runner.md)), TLS and remote-mode safety, file permissions on credentials, disk space, pending migrations.
- [x] `office service install [--user]` writes a systemd unit (user or system) with the right `ExecStart` and environment. Docs cover macOS (launchd) and running the daemon in a container.
- [x] A container image (Dockerfile) for the daemon, with the docs explaining how the execution runner reaches the host's Docker or Podman (or runs rootless).

## Acceptance criteria

- `ai-office start` with a broken config exits non-zero with the validation error.
- `doctor` flags a literal `api_key` in `backends.yaml` and a missing execution runner.

## Related

- Depends on: [044](044-project-lifecycle-persistence.md) (graceful shutdown), [060](060-cli-foundation.md)
- Related: [053](053-https-and-remote-mode.md), [012](012-isolated-execution-runner.md)
