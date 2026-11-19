# 012 · Isolated execution runner

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 1 · Security | P0 | Security | L | C1 (reproduced), S2 |

## Problem

- `execute_code` (`src/worker/tools/codeTools.ts`) runs code with `node:vm`, which is not a security boundary. Host objects are passed into the sandbox. `console.log.constructor('return process')()` returns the daemon's real `process`, so any worker can run code on the host. This was reproduced.
- `execute_command` uses an allowlist of command names (`node`, `npm`, `git`, …) but doesn't check arguments. `node -e`, `npm run` and `git -c core.sshCommand=` can run anything.
- Commands run as the daemon user, with its environment, network access and file system.

## Goal

All code and command execution happens in a disposable, resource-limited sandbox that can only see the project folder.

## Tasks

- [x] Define an `ExecutionRunner` interface: `run({ cmd, args, cwd, env, timeoutMs, network }): { stdout, stderr, exitCode, truncated }`.
- [x] Implement a container runner (Docker or Podman, detected at startup):
  - project folder mounted read-write at `/workspace`, nothing else mounted
  - non-root user, `--network none` by default
  - CPU, memory and pids limits, read-only root filesystem
  - a configurable image per position (`execution.image`)
- [x] Optional: a Linux-only `bubblewrap` runner for hosts without containers.
- [x] Replace `execute_code` with "run a script in language X" through the runner, and remove the `node:vm` implementation completely.
- [x] `execute_command` goes through the runner. The allowlist stays as policy, but isolation no longer depends on it.
- [x] Cap output size. Kill the process on timeout. Never inherit the daemon's environment (pass an explicit allowlist).
- [x] If no runner is available, execution tools are disabled and `doctor` explains why. Never fall back to running on the host.
- [x] Config: `execution.runner: docker | podman | bwrap | disabled`, `execution.network: none | egress`.

## Acceptance criteria

- The `console.log.constructor` escape from the audit can't reach the host process.
- `node -e "require('fs').readFileSync('/etc/passwd')"` can't read host files outside `/workspace`.
- A runaway script is killed at its timeout and memory limit.

## Related

- Depends on: [010](010-sandbox-path-guard.md), [011](011-enforce-position-tool-allowlist.md)
- Blocks: [071](071-security-test-suite.md)
- Related: [063](063-daemon-lifecycle.md) (`doctor` checks for a runner)
