# 010 · Sandbox path guard for file tools

| Wave | Priority | Category | Size | Findings |
|---|---|---|---|---|
| 1 · Security | P0 | Security | S | C2 (reproduced) |

## Problem

`read_file`, `write_file` and `list_files` (`src/worker/tools/fileTools.ts:25` and similar) check `fullPath.startsWith(path.resolve(root))`.

- A sandbox at `/work/proj` can reach `/work/proj-secret`. This was reproduced: `read_file('../proj-secret/key.txt')` returned the secret.
- Symlinks inside the project are followed out of the sandbox.
- The `allowed_extensions`, `forbidden_paths` and `max_size_mb` settings in the position schema are never enforced.

## Goal

One shared, tested guard that every file-system tool uses.

## Tasks

- [x] Add `src/tools/fs-guard.ts` with `resolveInside(root, userPath, { mustExist })`:
  - realpath the root once
  - resolve the target (the parent's realpath for files that don't exist yet)
  - `const rel = path.relative(root, target)`; reject if `rel.startsWith('..')` or `path.isAbsolute(rel)`
  - reject symlinks that resolve outside the root
- [x] Enforce `workspace.forbidden_paths` (always include `.git/`, `.env*`, `.ai-office/*.db`), `allowed_extensions` and a per-file and total size limit.
- [x] Use the guard in all file tools and in `manage_project_doc`.
- [x] Unit tests: sibling prefix, `..`, absolute paths, symlink escape, Windows-style separators, creating a new file in a new folder.

## Acceptance criteria

- The reproduction from the audit (sibling folder read) is denied.
- A symlink pointing outside the project can't be read or written through.

## Related

- Blocks: [012](012-isolated-execution-runner.md) (mounts must use the same root), [071](071-security-test-suite.md)
- Related: [011](011-enforce-position-tool-allowlist.md)

## Review follow-ups (PR #57)

- [x] `read_file`/`write_file` open with `O_NONBLOCK` and refuse non-regular files, so a FIFO can't block the process.
- [x] The workspace size limit skips `.git`, `node_modules` and `.ai-office`, and tolerates files that vanish mid-walk.
- [x] `.ai-office/project.md` and `.ai-office/lancedb/` are forbidden for the generic file tools (only `manage_project_doc` writes `project.md`); wiki pages stay writable.
- [x] `.env*` narrowed to `.env` and `.env.*`; `""` in `allowed_extensions` allows files without an extension.
- [x] Default forbidden paths apply even when a tool is built without a policy.
- [x] Hard-linked files are refused; on Linux the opened descriptor is checked against the root (parent-swap race); absolute paths through a symlinked root are accepted.
- [x] `manage_project_doc` reads and writes through the guarded helpers.
